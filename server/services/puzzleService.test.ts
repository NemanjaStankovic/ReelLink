import { describe, expect, it, vi } from 'vitest'
import { buildGraph, findShortestDistances, findShortestPath, isValidNextEntity } from '../../src/game/graph.js'
import type { GameEntity } from '../../src/game/model.js'
import type { CatalogEntity } from '../../src/api/types.js'
import { PuzzleService } from './puzzleService.js'

const movie = (id: string, name: string): CatalogEntity => ({
  id, kind: 'movie', name, year: null, imageUrl: null, description: '', popularity: 1,
})
const tv = (id: string, name: string): CatalogEntity => ({
  id, kind: 'tv', name, year: null, imageUrl: null, description: '', popularity: 1,
})
const actor = (id: string, name: string): CatalogEntity => ({
  id, kind: 'actor', name, year: null, imageUrl: null, description: '', popularity: 1,
})

const createValidationCatalog = (includeMinorShortcut: boolean) => {
  const movies = [movie('0', 'Seed Film'), movie('1', 'Middle Film'), movie('2', 'Target Film')]
  const actors = [actor('10', 'First Actor'), actor('11', 'Second Actor')]
  const minorActor = { ...actor('12', 'Minor Actor'), popularity: 0 }

  return {
    getTrendingMovies: async () => [movies[0]],
    getConnections: async (kind: CatalogEntity['kind'], id: string) => {
      if (kind === 'movie') return id === '0' ? [actors[0]] : id === '1' ? [actors[1]] : []
      if (kind === 'actor') return id === '10' ? [movies[1]] : id === '11' ? [movies[2]] : []
      return []
    },
    getValidationConnections: async (kind: CatalogEntity['kind'], id: string) => {
      if (kind === 'movie') {
        if (id === '0') return [actors[0], minorActor]
        if (id === '1') return [actors[0], actors[1]]
        if (id === '2') return includeMinorShortcut ? [actors[1], minorActor] : [actors[1]]
      }
      if (kind === 'actor') {
        if (id === '10') return [movies[1]]
        if (id === '11') return [movies[2]]
        if (id === '12') return [movies[0], ...(includeMinorShortcut ? [movies[2]] : [])]
      }
      return []
    },
  }
}

describe('PuzzleService', () => {
  it('creates a connected puzzle whose shortest distance matches its returned graph', async () => {
    const movies = [movie('1', 'Film One'), movie('2', 'Film Two'), movie('3', 'Film Three')]
    const actors = [actor('10', 'Actor One'), actor('20', 'Actor Two'), actor('30', 'Actor Three')]
    const casts = new Map([
      ['1', [actors[0]]],
      ['2', [actors[0], actors[1]]],
      ['3', [actors[1], actors[2]]],
    ])
    const filmographies = new Map([
      ['10', [movies[0], movies[1]]],
      ['20', [movies[1], movies[2]]],
      ['30', [movies[2]]],
    ])
    const service = new PuzzleService({
      getTrendingMovies: async () => movies,
      getConnections: async (kind, id) => kind === 'movie'
        ? casts.get(id) ?? []
        : filmographies.get(id) ?? [],
    })

    const puzzle = await service.createRandomPuzzle()
    const entities: GameEntity[] = puzzle.graph.nodes.map((entity) => ({
      id: `${entity.kind}:${entity.id}`,
      kind: entity.kind,
      name: entity.name,
    }))
    const graph = buildGraph(
      entities,
      puzzle.graph.edges,
    )
    const shortest = findShortestPath(
      graph,
      `${puzzle.start.kind}:${puzzle.start.id}`,
      `${puzzle.target.kind}:${puzzle.target.id}`,
    )

    expect(shortest?.steps).toBe(puzzle.shortestSteps)
    expect(puzzle.shortestSteps).toBeGreaterThanOrEqual(2)
    expect(puzzle.shortestSteps).toBeLessThanOrEqual(9)
    expect(puzzle.start.id).not.toBe(puzzle.target.id)
  })

  it('updates shortest steps when validation discovers a shorter route', async () => {
    const service = new PuzzleService(createValidationCatalog(true))
    const random = vi.spyOn(Math, 'random').mockImplementationOnce(() => 0.7).mockReturnValue(0)

    try {
      const puzzle = await service.createRandomPuzzle()
      const graph = buildGraph(
        puzzle.graph.nodes.map((entity) => ({
          id: `${entity.kind}:${entity.id}`,
          kind: entity.kind,
          name: entity.name,
        })),
        puzzle.graph.edges,
      )

      expect(puzzle.validationStatus).toBe('validated')
      expect(puzzle.shortestSteps).toBe(2)
      expect(findShortestPath(
        graph,
        `${puzzle.start.kind}:${puzzle.start.id}`,
        `${puzzle.target.kind}:${puzzle.target.id}`,
      )?.steps).toBe(puzzle.shortestSteps)
    } finally {
      random.mockRestore()
    }
  })

  it('adds minor actors found in validated casts even when absent from sampled results', async () => {
    const service = new PuzzleService(createValidationCatalog(false))
    const random = vi.spyOn(Math, 'random').mockImplementationOnce(() => 0.7).mockReturnValue(0)

    try {
      const puzzle = await service.createRandomPuzzle()

      expect(puzzle.graph.nodes).toContainEqual(expect.objectContaining({
        id: '12',
        kind: 'actor',
        name: 'Minor Actor',
      }))
      expect(puzzle.graph.edges).toContainEqual({
        movieId: '0',
        actorId: '12',
        mediaKind: 'movie',
      })
      const graph = buildGraph(
        puzzle.graph.nodes.map((entity) => ({
          id: `${entity.kind}:${entity.id}`,
          kind: entity.kind,
          name: entity.name,
        })),
        puzzle.graph.edges,
      )
      const seedMovie = graph.entities.get('movie:0')
      expect(seedMovie).toBeDefined()
      if (seedMovie) expect(isValidNextEntity(graph, [seedMovie], 'actor:12')).toBe(true)
      expect(puzzle.shortestSteps).toBe(4)
    } finally {
      random.mockRestore()
    }
  })

  it('expands credits enough to support a nine-transition route for Gold puzzles', async () => {
    const movies = Array.from({ length: 3 }, (_, index) => movie(`${index}`, `Film ${index}`))
    const series = Array.from({ length: 2 }, (_, index) => tv(`${index}`, `Series ${index}`))
    const actors = Array.from({ length: 5 }, (_, index) => actor(`${index}`, `Actor ${index}`))
    const getConnections = vi.fn(async (kind: CatalogEntity['kind'], id: string) => {
      if (kind === 'movie') return actors[Number(id) * 2] ? [actors[Number(id) * 2]] : []
      if (kind === 'tv') return actors.slice(Number(id) * 2, Number(id) * 2 + 2)
      const mediaByActor = [series[0], movies[1], series[1], movies[2]]
      return mediaByActor[Number(id)] ? [mediaByActor[Number(id)]] : []
    })
    const service = new PuzzleService({
      getTrendingMovies: async () => [movies[0]],
      getConnections,
    })
    const random = vi.spyOn(Math, 'random').mockImplementationOnce(() => 0.95).mockReturnValue(0)

    try {
      const puzzle = await service.createRandomPuzzle()
      const graph = buildGraph(
        puzzle.graph.nodes.map((entity) => ({
          id: `${entity.kind}:${entity.id}`,
          kind: entity.kind,
          name: entity.name,
        })),
        puzzle.graph.edges,
      )

      expect(findShortestDistances(graph, 'movie:0').get('actor:4')).toBe(9)
      expect(getConnections.mock.calls.some(([kind]) => kind === 'tv')).toBe(true)
      expect(puzzle.graph.edges.some(({ mediaKind }) => mediaKind === 'tv')).toBe(true)
      expect(puzzle.shortestSteps).toBeGreaterThanOrEqual(7)
      expect(puzzle.shortestSteps).toBeLessThanOrEqual(9)
    } finally {
      random.mockRestore()
    }
  })

  it('limits the TV puzzle graph to the ten main cast members', async () => {
    const seedMovie = movie('1', 'Seed Film')
    const series = tv('1', 'Series')
    const actors = Array.from({ length: 25 }, (_, index) => actor(`${index + 1}`, `Actor ${index + 1}`))
    const getConnections = vi.fn(async (kind: CatalogEntity['kind'], id: string) => {
      if (kind === 'movie') return [actors[0]]
      if (kind === 'tv') return actors
      return id === actors[0].id ? [series] : []
    })
    const service = new PuzzleService({
      getTrendingMovies: async () => [seedMovie],
      getConnections,
    })
    const random = vi.spyOn(Math, 'random').mockImplementationOnce(() => 0.95).mockReturnValue(0)

    try {
      const puzzle = await service.createRandomPuzzle()

      expect(getConnections).toHaveBeenCalledWith('tv', series.id)
      expect(puzzle.graph.edges.filter(({ mediaKind, movieId }) =>
        mediaKind === 'tv' && movieId === series.id,
      )).toHaveLength(10)
    } finally {
      random.mockRestore()
    }
  })

  it('does not add puzzle paths through TV guest actors outside the main cast', async () => {
    const seedMovie = movie('1', 'Seed Film')
    const series = tv('99', 'Series')
    const mainActor = actor('10', 'Main Actor')
    const guestActor = actor('20', 'Guest Actor')
    const service = new PuzzleService({
      getTrendingMovies: async () => [seedMovie],
      getConnections: async () => [],
      getPuzzleConnections: async (kind) => {
        if (kind === 'movie') return [mainActor, guestActor]
        if (kind === 'actor') return [series]
        if (kind === 'tv') return [mainActor]
        return []
      },
    })
    const random = vi.spyOn(Math, 'random').mockImplementationOnce(() => 0.95).mockReturnValue(0)

    try {
      const puzzle = await service.createRandomPuzzle()
      const tvEdges = puzzle.graph.edges.filter(({ mediaKind, movieId }) =>
        mediaKind === 'tv' && movieId === series.id,
      )

      expect(tvEdges.map(({ actorId }) => actorId)).toEqual([mainActor.id])
    } finally {
      random.mockRestore()
    }
  })
})

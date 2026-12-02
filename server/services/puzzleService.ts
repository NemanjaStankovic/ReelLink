import { randomUUID } from 'node:crypto'
import { buildGraph, findShortestDistances, findShortestPath } from '../../src/game/graph.js'
import { getDifficultyTier } from '../../src/game/difficulty.js'
import type { DifficultyTier } from '../../src/game/difficulty.js'
import type { Credit, EntityKind, GameEntity, MediaKind } from '../../src/game/model.js'
import type { CatalogEntity, Puzzle } from '../../src/api/types.js'

interface PuzzleCatalog {
  getTrendingMovies(): Promise<CatalogEntity[]>
  getConnections(kind: EntityKind, id: string): Promise<CatalogEntity[]>
  getPuzzleConnections?(kind: EntityKind, id: string): Promise<CatalogEntity[]>
  getValidationConnections?(kind: EntityKind, id: string): Promise<CatalogEntity[]>
}

interface PuzzleCandidate {
  start: CatalogEntity
  target: CatalogEntity
  steps: number
}

const SEED_MOVIE_LIMIT = 4
const SEED_ACTOR_LIMIT = 3
const EXPANSION_BATCH_LIMIT = 2
const MAX_EXPANSION_ROUNDS = 4
const PUZZLE_TV_CAST_LIMIT = 10
const MAX_VALIDATION_CONNECTIONS = 20

const shuffled = <T>(items: T[]): T[] => {
  const result = [...items]
  for (let index = result.length - 1; index > 0; index--) {
    const swap = Math.floor(Math.random() * (index + 1))
    ;[result[index], result[swap]] = [result[swap], result[index]]
  }
  return result
}

type MediaEntity = CatalogEntity & { kind: MediaKind }

const entityKey = (entity: CatalogEntity): string => `${entity.kind}:${entity.id}`
const isMediaEntity = (entity: CatalogEntity): entity is MediaEntity => entity.kind !== 'actor'

const asGameEntity = (entity: CatalogEntity): GameEntity => ({
  id: entityKey(entity),
  kind: entity.kind,
  name: entity.name,
})

function chooseRequestedDifficulty(): DifficultyTier {
  const roll = Math.random()
  if (roll < 0.55) return 'bronze'
  if (roll < 0.9) return 'silver'
  return 'gold'
}

function findCandidatesByDifficulty(
  nodes: CatalogEntity[],
  credits: Credit[],
): Partial<Record<DifficultyTier, PuzzleCandidate>> {
  const graph = buildGraph(nodes.map(asGameEntity), credits)
  const candidates: Partial<Record<DifficultyTier, PuzzleCandidate>> = {}
  const counts: Record<DifficultyTier, number> = { bronze: 0, silver: 0, gold: 0 }

  for (let startIndex = 0; startIndex < nodes.length; startIndex++) {
    const start = nodes[startIndex]
    const distances = findShortestDistances(graph, entityKey(start))
    for (let targetIndex = startIndex + 1; targetIndex < nodes.length; targetIndex++) {
      const target = nodes[targetIndex]
      const steps = distances.get(entityKey(target))
      if (steps === undefined) continue
      const tier = getDifficultyTier(steps)
      if (!tier) continue

      counts[tier]++
      if (Math.random() < 1 / counts[tier]) candidates[tier] = { start, target, steps }
    }
  }

  return candidates
}

function chooseAvailableCandidate(
  candidates: Partial<Record<DifficultyTier, PuzzleCandidate>>,
  requestedDifficulty: DifficultyTier,
): PuzzleCandidate | undefined {
  const fallbackOrder: Record<DifficultyTier, DifficultyTier[]> = {
    bronze: ['bronze', 'silver', 'gold'],
    silver: ['silver', 'bronze', 'gold'],
    gold: ['gold', 'silver', 'bronze'],
  }
  for (const tier of fallbackOrder[requestedDifficulty]) {
    if (candidates[tier]) return candidates[tier]
  }
  return undefined
}

export class PuzzleService {
  constructor(private readonly catalog: PuzzleCatalog) {}

  private getPuzzleConnections(
    kind: EntityKind,
    id: string,
    tvConnections: Map<string, Promise<CatalogEntity[]>>,
  ): Promise<CatalogEntity[]> {
    const loadConnections = async () => {
      const connections = await (this.catalog.getPuzzleConnections
        ? this.catalog.getPuzzleConnections(kind, id)
        : this.catalog.getConnections(kind, id))
      return kind === 'tv' ? connections.slice(0, PUZZLE_TV_CAST_LIMIT) : connections
    }

    if (kind !== 'tv') return loadConnections()
    let connections = tvConnections.get(id)
    if (!connections) {
      connections = loadConnections()
      tvConnections.set(id, connections)
    }
    return connections
  }

  async createRandomPuzzle(): Promise<Puzzle> {
    const requestedDifficulty = chooseRequestedDifficulty()
    const seedMovies = shuffled(await this.catalog.getTrendingMovies()).slice(0, SEED_MOVIE_LIMIT)
    const entities = new Map<string, CatalogEntity>()
    const credits: Credit[] = []
    const creditKeys = new Set<string>()
    const expandedMediaKeys = new Set<string>()
    const expandedActorIds = new Set<string>()
    const tvConnections = new Map<string, Promise<CatalogEntity[]>>()
    const getPuzzleConnections = (kind: EntityKind, id: string) =>
      this.getPuzzleConnections(kind, id, tvConnections)

    const addCredit = (media: MediaEntity, actorId: string) => {
      const key = `${media.kind}:${media.id}:${actorId}`
      if (creditKeys.has(key)) return
      creditKeys.add(key)
      credits.push({ movieId: media.id, actorId, mediaKind: media.kind })
    }

    const addConnection = (entity: CatalogEntity, connection: CatalogEntity) => {
      if (entity.kind === 'actor' && isMediaEntity(connection)) {
        entities.set(entityKey(entity), entity)
        entities.set(entityKey(connection), connection)
        addCredit(connection, entity.id)
      } else if (isMediaEntity(entity) && connection.kind === 'actor') {
        entities.set(entityKey(entity), entity)
        entities.set(entityKey(connection), connection)
        addCredit(entity, connection.id)
      }
    }

    const expandMedia = async (mediaItems: CatalogEntity[]): Promise<CatalogEntity[]> => {
      const pending = mediaItems.filter(isMediaEntity)
        .filter((media) => !expandedMediaKeys.has(entityKey(media)))
      pending.forEach((media) => expandedMediaKeys.add(entityKey(media)))
      const casts = await Promise.all(pending.map(async (media) => {
        const connections = await getPuzzleConnections(media.kind, media.id)
        return { media, cast: connections }
      }))
      const actors = new Map<string, CatalogEntity>()
      for (const { media, cast } of casts) {
        entities.set(entityKey(media), media)
        for (const actor of cast) {
          entities.set(entityKey(actor), actor)
          actors.set(entityKey(actor), actor)
          addCredit(media, actor.id)
        }
      }
      return [...actors.values()]
    }

    const expandActors = async (actors: CatalogEntity[]): Promise<CatalogEntity[]> => {
      const pending = actors.filter((actor) => !expandedActorIds.has(actor.id))
      pending.forEach((actor) => expandedActorIds.add(actor.id))
      const filmographies = await Promise.all(pending.map(async (actor) => ({
        actor,
        credits: await getPuzzleConnections('actor', actor.id),
      })))
      const filteredFilmographies = await Promise.all(filmographies.map(async ({ actor, credits }) => ({
        actor,
        credits: await Promise.all(credits.filter(isMediaEntity).map(async (credit) => {
          if (credit.kind !== 'tv') return credit
          const mainCast = await getPuzzleConnections('tv', credit.id)
          return mainCast.some(({ id }) => id === actor.id) ? credit : null
        })),
      })))
      const media = new Map<string, CatalogEntity>()
      for (const { actor, credits: filmography } of filteredFilmographies) {
        entities.set(entityKey(actor), actor)
        for (const credit of filmography) {
          if (!credit) continue
          entities.set(entityKey(credit), credit)
          media.set(entityKey(credit), credit)
          addCredit(credit, actor.id)
        }
      }
      return [...media.values()]
    }

    const seedActors = await expandMedia(seedMovies)
    const seedActorsToExpand = shuffled(seedActors).slice(0, SEED_ACTOR_LIMIT)
    let mediaFrontier = await expandActors(seedActorsToExpand)
    let candidates = findCandidatesByDifficulty([...entities.values()], credits)

    for (let round = 0; round < MAX_EXPANSION_ROUNDS; round++) {
      if (requestedDifficulty !== 'gold' && candidates[requestedDifficulty]) break
      const mediaToExpand = shuffled(mediaFrontier.filter((media) => !expandedMediaKeys.has(entityKey(media))))
        .slice(0, EXPANSION_BATCH_LIMIT)
      if (mediaToExpand.length === 0) break

      const discoveredActors = await expandMedia(mediaToExpand)
      candidates = findCandidatesByDifficulty([...entities.values()], credits)
      if ((requestedDifficulty !== 'gold' && candidates[requestedDifficulty])
        || round === MAX_EXPANSION_ROUNDS - 1) break

      const actorsToExpand = shuffled(discoveredActors.filter((actor) => !expandedActorIds.has(actor.id)))
        .slice(0, EXPANSION_BATCH_LIMIT)
      if (actorsToExpand.length === 0) break
      mediaFrontier = await expandActors(actorsToExpand)
      candidates = findCandidatesByDifficulty([...entities.values()], credits)
      if (requestedDifficulty !== 'gold' && candidates[requestedDifficulty]) break
    }

    let selected = chooseAvailableCandidate(candidates, requestedDifficulty)
    if (!selected) {
      throw new Error('TMDB did not provide enough connected credits to create a puzzle.')
    }

    let shortestSteps = selected.steps
    let validationStatus: Puzzle['validationStatus'] = 'sampled'
    if (this.catalog.getValidationConnections) {
      validationStatus = 'validated'
      const expandedEntities = new Set<string>()
      let validationCount = 0

      const validateCandidate = async (candidate: PuzzleCandidate): Promise<number> => {
        while (validationCount < MAX_VALIDATION_CONNECTIONS) {
          const graph = buildGraph([...entities.values()].map(asGameEntity), credits)
          const path = findShortestPath(graph, entityKey(candidate.start), entityKey(candidate.target))
          if (!path) {
            throw new Error('Could not validate a connected puzzle from the available credits.')
          }
          const nextEntity = path.entities
            .map(({ id }) => entities.get(id))
            .find((entity): entity is CatalogEntity =>
              entity !== undefined && !expandedEntities.has(entityKey(entity)),
            )
          if (!nextEntity) return path.steps

          const key = entityKey(nextEntity)
          expandedEntities.add(key)
          validationCount++
          const connections = await this.catalog.getValidationConnections!(nextEntity.kind, nextEntity.id)
          for (const connection of connections) addConnection(nextEntity, connection)
        }

        const graph = buildGraph([...entities.values()].map(asGameEntity), credits)
        const path = findShortestPath(graph, entityKey(candidate.start), entityKey(candidate.target))
        if (!path) {
          throw new Error('Could not validate a connected puzzle from the available credits.')
        }
        return path.steps
      }

      for (let attempt = 0; attempt < 3; attempt++) {
        shortestSteps = await validateCandidate(selected)
        if (getDifficultyTier(shortestSteps)) break

        const validatedCandidates = findCandidatesByDifficulty([...entities.values()], credits)
        const replacement = chooseAvailableCandidate(validatedCandidates, requestedDifficulty)
        if (!replacement
          || (replacement.start.id === selected.start.id && replacement.start.kind === selected.start.kind
            && replacement.target.id === selected.target.id && replacement.target.kind === selected.target.kind)) {
          throw new Error('TMDB did not provide enough connected credits to create a puzzle.')
        }
        selected = replacement
      }
      if (!getDifficultyTier(shortestSteps)) {
        throw new Error('TMDB did not provide enough connected credits to create a puzzle.')
      }
    }

    if (Math.random() < 0.5) [selected.start, selected.target] = [selected.target, selected.start]

    return {
      id: randomUUID(),
      source: 'random',
      creatorId: null,
      validationStatus,
      publicationStatus: 'unpublished',
      start: selected.start,
      target: selected.target,
      shortestSteps,
      graph: {
        nodes: [...entities.values()],
        edges: credits,
      },
    }
  }
}

import type { Credit } from './model.js'

export interface HintEntity {
  id: string
  kind: 'movie' | 'tv' | 'actor'
  popularity: number
}

export interface PuzzleHint<T extends HintEntity = HintEntity> {
  kind: 'popular-film' | 'top-billed-actor'
  entity: T
}

export function selectPuzzleHints<T extends HintEntity>(
  target: T,
  connections: T[],
): PuzzleHint<T>[] {
  const kind = target.kind === 'actor' ? 'popular-film' : 'top-billed-actor'
  const candidates = target.kind === 'actor'
    ? connections.filter((entity) => entity.kind !== 'actor').sort((a, b) => b.popularity - a.popularity)
    : connections.filter((entity) => entity.kind === 'actor')

  return candidates.slice(0, 5).map((entity) => ({ kind, entity }))
}

export function selectPuzzleHint<T extends HintEntity>(
  target: T,
  connections: T[],
): PuzzleHint<T> | null {
  return selectPuzzleHints(target, connections)[0] ?? null
}

export function selectPuzzleHintsFromGraph<T extends HintEntity>(
  target: T,
  entities: T[],
  credits: Credit[],
): PuzzleHint<T>[] {
  const connectedIds = new Set<string>()
  for (const credit of credits) {
    if (target.kind === 'actor' && credit.actorId === target.id) {
      connectedIds.add(`${credit.mediaKind ?? 'movie'}:${credit.movieId}`)
    } else if (target.kind !== 'actor'
      && (credit.mediaKind ?? 'movie') === target.kind
      && credit.movieId === target.id) {
      connectedIds.add(`actor:${credit.actorId}`)
    }
  }
  const connections = entities.filter((entity) =>
    connectedIds.has(`${entity.kind}:${entity.id}`),
  )
  return selectPuzzleHints(target, connections)
}

export function selectPuzzleHintFromGraph<T extends HintEntity>(
  target: T,
  entities: T[],
  credits: Credit[],
): PuzzleHint<T> | null {
  return selectPuzzleHintsFromGraph(target, entities, credits)[0] ?? null
}

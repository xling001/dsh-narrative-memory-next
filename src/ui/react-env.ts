/**
 * Ambient React & DSH ModuleLoader runtime bindings shared by `src/ui/*.ts`.
 * At runtime these identifiers are injected by `scripts/build-client.mjs`'s factory scope.
 */

export interface VNode {
  readonly type: unknown
  readonly props: Record<string, unknown>
  readonly children: unknown[]
}

export type Child = VNode | string | number | boolean | null | undefined | readonly Child[]

export type ComponentFn<P = Record<string, unknown>> = (props: P) => Child

declare global {
  function h(
    type: string | ComponentFn<any>,
    props?: Record<string, unknown> | null,
    ...children: Child[]
  ): VNode
  function useState<T>(initial: T | (() => T)): readonly [T, (next: T | ((prev: T) => T)) => void]
  function useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void
}

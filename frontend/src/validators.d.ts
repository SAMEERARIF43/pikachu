declare module 'virtual:contract-validators' {
  type Name = keyof typeof import('@pikachu/contracts').definitions
  const validators: Record<Name, (value: unknown) => boolean>
  export default validators
}

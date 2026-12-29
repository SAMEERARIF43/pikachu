declare module "virtual:contract-validators" {
  const validators: Record<string, (data: unknown) => boolean>;
  export default validators;
}

export interface CommandSpec {
  id: string;
  label: string;
  command: string;
  args: string[];
  requiresConfirmation: boolean;
}

export function isCommandAllowed(spec: CommandSpec, allowlist: CommandSpec[]): boolean {
  return allowlist.some((a) => a.id === spec.id && a.command === spec.command && JSON.stringify(a.args) === JSON.stringify(spec.args));
}

/**
 * One line of service-specific info on a service card ("3 files · 3MB"). The backend composes the
 * wording, so the dashboard needs to know nothing about which service types have which facts.
 */
export type ServiceFact =
  | { kind: 'metric'; label: string; value: string }
  /** The service has this fact but it couldn't be read; `reason` is shown on hover. */
  | { kind: 'unavailable'; label: string; reason: string; /** The whole line, when "<label> unavailable" is not the wording for it. */ text?: string }

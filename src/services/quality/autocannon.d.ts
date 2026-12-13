/** Minimal type shape for the autocannon result fields this project reads. */
declare module 'autocannon' {
  export type AutocannonLatency = {
    readonly average: number;
    readonly p50: number;
    readonly p90: number;
    readonly p97_5: number;
    readonly p99: number;
    readonly totalCount: number;
  };

  export type AutocannonResult = {
    readonly requests: {
      readonly sent: number;
      readonly sample: number;
      readonly average?: number;
      readonly total?: number;
    };
    readonly non2xx: number;
    readonly errors: number;
    readonly latency: AutocannonLatency;
  };

  export type AutocannonOptions = {
    readonly url: string;
    readonly method?: string;
    readonly timeout?: number;
    readonly amount?: number;
    readonly connections?: number;
  };

  const autocannon: (options: AutocannonOptions) => Promise<AutocannonResult>;
  export default autocannon;
}

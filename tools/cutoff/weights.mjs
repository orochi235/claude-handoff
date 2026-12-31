// What a call's tokens cost, in input-token equivalents.
export const READ = 0.1, WRITE_5M = 1.25, WRITE_1H = 2, OUTPUT = 5;

/** A call's tokens by kind. Cache writes go by lifetime where the usage gives one, and to `wUnsplit` where it does not. */
export function tokensOf(usage) {
  const lifetimes = usage.cache_creation;
  const split = lifetimes?.ephemeral_5m_input_tokens != null || lifetimes?.ephemeral_1h_input_tokens != null;
  return {
    input: usage.input_tokens ?? 0,
    read: usage.cache_read_input_tokens ?? 0,
    w5: split ? lifetimes.ephemeral_5m_input_tokens ?? 0 : 0,
    w1h: split ? lifetimes.ephemeral_1h_input_tokens ?? 0 : 0,
    wUnsplit: split ? 0 : usage.cache_creation_input_tokens ?? 0,
    out: usage.output_tokens ?? 0,
  };
}

/** What those tokens cost, by kind. A write with no lifetime is priced as a 1-hour one. */
export const pricesOf = (t) => ({ input: t.input, read: READ * t.read, w5: WRITE_5M * t.w5, w1h: WRITE_1H * (t.w1h + t.wUnsplit), out: OUTPUT * t.out });

export const total = (prices) => Object.values(prices).reduce((a, b) => a + b, 0);

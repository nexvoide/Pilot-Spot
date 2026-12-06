import { z } from 'zod';
const sourceSchema = z.object({ name: z.string(), url: z.string().url() });
export const fundamentalsSchema = z.object({
  symbol: z.string(), asOf: z.number(), coverage: z.enum(['project', 'macro', 'market-only']),
  facts: z.array(z.object({ label: z.string(), text: z.string(), source: sourceSchema })),
  updates: z.array(z.object({ title: z.string(), url: z.string().url(), publishedAt: z.number(), source: z.string() })),
  news: z.object({ state: z.enum(['checked', 'saved', 'unavailable', 'not-covered']), checkedAt: z.number().nullable(), lastSuccessAt: z.number().nullable(), source: sourceSchema.nullable() }),
  macro: z.object({ date: z.string(), yield10y: z.number().finite().nullable(), realYield10y: z.number().finite().nullable(), source: sourceSchema, checkedAt: z.number() }).nullable(),
});
export type Fundamentals = z.infer<typeof fundamentalsSchema>;

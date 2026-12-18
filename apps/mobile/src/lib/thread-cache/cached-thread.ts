import { z } from "zod";

export const cachedThreadSummarySchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  title: z.string(),
  projectName: z.string().nullable(),
  depth: z.number().int().nonnegative(),
  latestAttentionAt: z.number(),
  marker: z.enum(["none", "unread", "needs-input", "error"]),
  stamp: z.string(),
});
export type CachedThreadSummary = z.infer<typeof cachedThreadSummarySchema>;

export const cachedThreadListSchema = z.object({
  savedAt: z.number(),
  threads: z.array(cachedThreadSummarySchema),
});
export type CachedThreadList = z.infer<typeof cachedThreadListSchema>;

export const cachedThreadEntrySchema = z.object({
  id: z.string(),
  kind: z.enum(["user", "assistant", "activity", "error"]),
  text: z.string(),
});
export type CachedThreadEntry = z.infer<typeof cachedThreadEntrySchema>;

export const cachedThreadSchema = z.object({
  savedAt: z.number(),
  entries: z.array(cachedThreadEntrySchema),
});
export type CachedThread = z.infer<typeof cachedThreadSchema>;

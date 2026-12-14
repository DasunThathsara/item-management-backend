import { z } from 'zod';
export const itemSchema = z.object({
  name: z.string().trim().min(1).max(120),
  quantity: z.number().int().min(0).max(100000000),
  category: z.string().trim().min(1).max(60)
}).strict();
export const categorySchema = z.object({ name: z.string().trim().min(1).max(60) }).strict();

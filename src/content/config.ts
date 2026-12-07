import { defineCollection, z } from "astro:content"

const blog = defineCollection({
  type: "content",
  schema: z.object({
    title: z.string(),
    summary: z.string(),
    date: z.coerce.date(),
    tags: z.array(z.string()),
    draft: z.boolean().optional(),
  }),
})

const projects = defineCollection({
  type: "content",
  schema: z.object({
    title: z.string(),
    summary: z.string(),
    date: z.coerce.date(),
    tags: z.array(z.string()),
    draft: z.boolean().optional(),
    demoUrl: z.string().optional(),
    repoUrl: z.string().optional(),
  }),
})

// In a double-quoted YAML string a backslash starts an escape, so "C:\build" parses to
// "C:" + backspace + "uild" with no error. A control character like that makes rss.xml
// invalid XML, and feed readers then drop the whole feed.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/
function noControlCharacters<C extends { schema?: unknown }>(collection: C): C {
  if (!(collection.schema instanceof z.ZodType)) throw new Error("noControlCharacters needs a collection with a zod schema")
  return {
    ...collection,
    schema: collection.schema.superRefine((data, ctx) => {
      for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
        for (const [i, text] of (Array.isArray(value) ? value : [value]).entries()) {
          const found = typeof text === "string" ? text.match(CONTROL) : null
          if (!found) continue
          const code = found[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: Array.isArray(value) ? [key, i] : [key],
            message: `has a control character (U+${code}). In double quotes a backslash starts an escape: write \\\\ or use single quotes.`,
          })
        }
      }
    }),
  }
}

export const collections = { blog: noControlCharacters(blog), projects: noControlCharacters(projects) }

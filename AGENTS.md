<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

## Working rules

- The store's visible text is Brazilian Portuguese. When text lives in lib/i18n/dictionaries.ts, update both the Portuguese and the English version.
- Never invent seller details, delivery times, reviews, product specs or product results. If a fact is missing, ask me or hide the field.
- Never print, log or commit values from .env files. Refer to variables by name only.
- Do not change prisma/schema.prisma, run migrations, run seeds or change database data unless I ask for it.
- Change only what I ask for. Do not redesign or refactor other parts.
- When you finish, run "npx tsc --noEmit", run eslint on the files you changed, and run "npm run build". The full lint already has 3 old errors, so do not fix those. The build needs a running database. If it cannot connect, tell me and do not change code to get around it.
- End by listing the files you changed and how I can check the result in the browser.
- Do not push or deploy. I will do that.

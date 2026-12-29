# Add words or a language

## Words

Edit `packs/core/words.txt`. A line starting with `#` opens a section with a topic and part of speech. Other lines are the word and a short meaning:

```
# food noun
bread|food baked from flour
orange (fruit)|a round fruit with thick skin and sweet juice
```

- Write the meaning yourself in simple English. Don't copy a dictionary.
- When a word has several meanings, add one line for each, with a hint in brackets.
- Words near the top of a section are handed out first.

Don't change the English word on an existing line, because its identity comes from that word. Run `npm test` before sending the change.

## A language

1. Add a row to `languages` in a new migration, for example `insert into languages values ('to', 'Tonga')`. Check the code first: similar names can be different languages.
2. Create its tasks: `insert into tasks (concept_id, lang) select id, 'to' from concepts`.
3. Add it to `LANGS` and `Lang` in `web/src/api.ts`, and its dialects in `web/src/TaskView.tsx`.
4. Find at least three fluent people, and one to act as language lead.

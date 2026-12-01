# Guess dictionary source

`webster-5-letter.json` is the sorted, lowercase, five-letter subset of the `web2` word list shipped with macOS and FreeBSD. The list is based on Webster's Second International Dictionary (1934). The accompanying system README says the 1934 copyright has lapsed according to the supplier.

The base list is broad but historical. `allowed-words.ts` adds common modern and inflected forms in `commonAdditions`. The daily answer schedule remains separately curated in `src/server/config/daily-words.json`.

The source list includes some rare or obsolete spellings and does not contain every modern term. Review player feedback and add valid missing guesses to `commonAdditions`.

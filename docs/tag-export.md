# Tag export format

A tag export holds the tag vocabulary of one library as JSON. You can read it back into the same library or into a different library.

The export holds:

- each tag, with its aliases, category flag, own color, and wiki;
- each tag-tag relationship, with its values: parent, component, text, number, and tag.

The export does not hold data that is attached to a file: file tags, file values, exemplars, and file counts.

## API

| Route                                       | Capability       | Result                                                                        |
| ------------------------------------------- | ---------------- | ----------------------------------------------------------------------------- |
| `GET /api/libraries/:libraryId/tag-export`  | `can_read`       | The export, as a JSON download.                                               |
| `POST /api/libraries/:libraryId/tag-import` | `can_create_tag` | `{ tagsCreated, tagsMatched, aliasesAdded, relationshipsAdded, valuesAdded }` |

The import body is the export. Its limit is 50 MB; the other API routes keep the 100 kB limit. For the other routes, see [api.md](server/api.md). On the Libraries page, each library card has **Export tags** and, with `can_create_tag`, **Import tags**.

## Format (version 1)

```json
{
  "format": "tagpile-tags",
  "version": 1,
  "exportedAt": "2026-12-18T12:00:00.000Z",
  "library": "Photos",
  "tags": [
    {
      "id": 12,
      "aliases": [
        { "text": "Alice", "primary": true, "shorthand": false },
        { "text": "Ali", "primary": false, "shorthand": true }
      ],
      "isCategory": false,
      "color": null,
      "wikiText": "Wears [[31|the hat]].",
      "relationships": [
        { "tag": 7, "values": [{ "kind": "parent", "primary": true }] },
        {
          "tag": 31,
          "values": [
            { "kind": "component", "recursive": false, "attributed": true },
            { "kind": "text", "text": "blue" },
            { "kind": "number", "number": 3.5 },
            { "kind": "tag", "tag": 40 }
          ]
        }
      ]
    }
  ]
}
```

- `id` is the tag id in the source library. It is only a key in the file: `relationships[].tag`, a `tag` value, and the `[[id]]` wiki links refer to it.
- A relationship is the instance of tag `tag` on the tag that holds it. A relationship with no values is a plain link, for example from a `[[link]]` in the wiki.
- A `tag` value points at the instance of its `tag` on the same subject tag.
- `color` is the tag's own color. `null` inherits from the parent chain.

The import accepts a file without `exportedAt`, `library`, `isCategory`, `color`, `wikiText`, `relationships`, or `values`.

## Checks

The import checks the whole file before it changes anything. Each of these gets `400`:

- `format` is not `tagpile-tags`, or `version` is not `1`.
- The file holds more than 100,000 tags.
- Two tags have the same `id`.
- A tag has no aliases, or an alias text is empty or `*`.
- A relationship or a `tag` value points at a tag that is not in the file.
- A tag has a relationship to itself, or more than one relationship to the same tag.
- A relationship has more than one `parent` value or more than one `component` value.
- A `tag` value points at the tag of its own relationship.
- The primary parents make a cycle. The primary parent of a tag is its parent value with `primary: true`, else its first parent value.

The import cleans these without an error:

- A duplicate alias text in one tag is dropped.
- When no alias has `primary: true`, the first alias is the primary. When more than one has it, the first one wins. Only the first alias with `shorthand: true` keeps the flag.
- An empty or blank `color` becomes `null`.

## Import rules

The import runs in one transaction. If one tag fails, for example because of an alias clash among siblings or a parent cycle, nothing changes and the reply is `400` or `409`.

1. An export tag **matches** a library tag when the library tag has the primary alias of the export tag as one of its aliases, and both tags are in the same place: the library tag has the match of the export tag's primary parent as a parent, or both are roots. Alias text is unique among siblings, so at most one tag matches. A tag whose primary parent the import created never matches.
2. A matched tag keeps its color, category flag, and wiki. It gets the aliases, relationships, and values that it does not have. An added alias is never primary. An added alias is shorthand only when the export marks it and the matched tag has no shorthand alias.
3. The import creates every other tag with all of its data. In the wiki of a created tag, it rewrites the `[[id]]` and `[[id|label]]` links to the new ids. An alias link (`[[Alice]]`) stays as it is. The wiki of a matched tag does not change.
4. A value is added only when the relationship does not have it: one `parent`, one `component`, and no equal `text`, `number`, or `tag` value. A `parent` value is primary only when the export marks it and the subject tag has no primary parent yet. So a matched tag that has a primary parent keeps it.
5. The import does not remove anything.

An import of an export into its own library changes nothing.

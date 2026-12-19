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

The import body is the export. Its limit is 50 MB; the other API routes keep the 100 kB limit. On the Libraries page, each library card has **Export tags** and, with `can_create_tag`, **Import tags**.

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

The import accepts a file without `exportedAt`, `library`, `isCategory`, `color`, `wikiText`, `relationships`, or `values`. When no alias has `primary: true`, the first alias is the primary.

## Import rules

The import runs in one transaction. If one tag fails, for example because of an alias clash among siblings or a parent cycle, nothing changes and the reply is `400` or `409`.

1. An export tag **matches** a library tag when the library tag has the primary alias of the export tag as one of its aliases, and both tags are in the same place: under the matched primary parent, or both are roots. Alias text is unique among siblings, so at most one tag matches.
2. A matched tag keeps its color, category flag, and wiki. It gets the aliases, relationships, and values that it does not have. A matched tag that has a primary parent keeps it.
3. The import creates every other tag with all of its data. It rewrites the `[[id]]` and `[[id|label]]` wiki links to the new ids. An alias link (`[[Alice]]`) stays as it is.
4. The import does not remove anything.

An import of an export into its own library changes nothing.

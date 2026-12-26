# Search

Type a query in the search box on the **Browse** page. TagPile shows the files of the library that match it. This guide describes the query language. For the tag model (parents, components, values), see [Tags](server/tags.md).

## Examples

| Query                                      | Finds                                                                        |
| ------------------------------------------ | ---------------------------------------------------------------------------- |
| `cat`                                      | Files with the tag Cat, or with a tag below Cat.                             |
| `cat dog`                                  | Files with Cat and Dog. This is the same as `cat and dog`.                   |
| `cat or dog`                               | Files with Cat, Dog, or both.                                                |
| `cat not dog`                              | Files with Cat but without Dog.                                              |
| `(cat or dog) not "black and white"`       | Files with Cat or Dog, without the tag named `black and white`.              |
| `pet/mario`                                | Files with the Mario tag that is below Pet, but not another tag named Mario. |
| `rating:>7`                                | Files with a number value above 7 on Rating.                                 |
| `author:~smith`                            | Files with a text value on Author that contains `smith`.                     |
| `cat:#orange`                              | Files where the tag Orange is a value on Cat.                                |
| `description:*`                            | Files with any value on Description.                                         |
| `not *`                                    | Files with no tags.                                                          |
| `type:image size:>5MB`                     | Pictures larger than 5 MB.                                                   |
| `dir:photos/2024`                          | Files in the directory `photos/2024` or below it.                            |
| `similar`                                  | Files with more than one version.                                            |
| `set:>=2`                                  | Files that share sets with two or more other files.                          |
| `created_at:>=2024-01-01 sort:-created_at` | Files created in 2024 or later, newest first.                                |

An empty query finds all files of the library.

## Terms and operators

A query is a list of **terms**. A term is a tag, a tag with a value filter, or a file information filter. A query can also hold **commands**, such as `sort:size`.

- Two terms next to each other must both match. `cat dog` is the same as `cat and dog`.
- `or` finds files that match one term or the other.
- `not` finds files that do not match the next term.
- Parentheses group terms: `(cat or dog) and not wet`.
- `not` binds most tightly, then `and`, then `or`. So `not a b or c` means `((not a) and b) or c`.
- TagPile ignores the case of `and`, `or`, and `not`. To search for a tag with one of these names, put the name in quotes: `"and"`.

## Tags

A tag name finds the files that have that tag.

- The name matches any alias of the tag. The match is exact, and the case of the letters counts: `Cat` does not find a tag named `cat`. The search box suggests names as you type, and it writes them correctly.
- When several tags have the same name, the term finds the files of all of them.
- A name that is not a tag finds nothing. It is not an error.
- A tag also finds the files of each tag below it (its children, their children, and so on). See [Parents and components](#parents-and-components).
- A tag that is used as a value is also on the file. So `orange` finds a file with `Cat:Orange`. To find only the files where Orange is a value, use `*:orange`.
- `*` alone means any tag. `*` finds the files with at least one tag. `not *` finds the files with no tags.

### Paths

A path `a/b` finds the tags named `b` that have an ancestor named `a`. The ancestor can be at any depth: `animal/mario` also finds Mario when Pet is between Animal and Mario. Use a path when two tags have the same name.

### Quotes

Put a name in double quotes when it holds a space or one of these characters: `(`, `)`, `:`, `?`, `~`, `"`, or `/`. Example: `"black and white"`, `"10:30"`.

- In quotes, `\"` is a double quote and `\\` is a backslash.
- A quoted name is never a path. `"AC/DC"` is one tag named `AC/DC`.
- A quoted name is never file information or a keyword. `"type"` is the tag named `type`.
- `"*"` is an error, because `*` cannot be a tag name.

The search box adds the quotes when it suggests a name that needs them.

## Values

A tag on a file can hold values: text, numbers, other tags, and anchors (a time range or an image region). Put a **value filter** after the tag name and a colon.

| Filter         | Matches a value that                                                                          |
| -------------- | --------------------------------------------------------------------------------------------- |
| `cat:*`        | exists. Any value matches.                                                                    |
| `cat:orange`   | is the text `orange`, or the tag Orange or a tag below it. `cat:5` also matches the number 5. |
| `cat:"orange"` | is the text `orange`. Only text values.                                                       |
| `cat:~orange`  | is text that contains `orange`. `cat:~"two words"` also works.                                |
| `cat:#orange`  | is the tag Orange or a tag below it. Only tag values. `cat:#pet/orange` takes a path.         |
| `page:>4`      | is a number above 4. Also `<`, `<=`, `>=`, and `=`.                                           |
| `*:person`     | is the tag Person (or the text `person`), on any tag.                                         |

Rules:

- A term matches when any value of the tag matches. One tag on a file can have several values.
- Text filters ignore the case of the letters A to Z.
- A value of one kind never matches a filter for another kind. `page:>4` reads only number values. A text value `5` does not match.
- A comparison needs a number, such as `4`, `-2`, or `0.5`. `rating:>high` is an error.
- A tag value also matches when the value is a tag below the one in the filter. When Person is a child of Creator, `author:creator` finds a file with `Author:Person`.

### Value kinds

`?` and a kind name limit the term to values of that kind: `text`, `number`, `tag`, or `anchor`.

- `cat?anchor` finds files where Cat has an anchor value.
- `not cat?anchor` finds files where Cat has no anchor value (or where Cat is not on the file).
- Put the kind after a filter to combine them: `cat:orange?tag` is the same as `cat:#orange`.

Anchors have no filter of their own. Use `?anchor` to find them.

### Chains

`a:b:c` is the same as `a:b and b:c`. Example: `mario:shorts:blue` finds files where Shorts is a value on Mario, and Blue is a value on Shorts. Each tag is on a file only one time, so the Shorts in the two pairs is the same tag on the same file.

Only plain names can come before the last part of a chain. The last part can be any filter: `mario:shorts:~blu`. A kind applies to the last pair.

## File information

These names filter by the information of the file, not by its tags:

| Name          | Filter                                                                                                                      | Example                    |
| ------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `type`        | The kind of file: `image`, `video`, `audio`, `text`, `document`, `archive`, or `other`. TagPile sets it from the extension. | `type:video`               |
| `extension`   | The file extension, with or without the dot. Case does not matter.                                                          | `extension:jpg`            |
| `size`        | The file size.                                                                                                              | `size:>500KB`              |
| `created_at`  | The creation date that the file system gave at the scan.                                                                    | `created_at:<2020-01-01`   |
| `modified_at` | The last change date that the file system gave at the scan.                                                                 | `modified_at:>=2024-06-01` |
| `dir`         | A directory of the library, with its subdirectories.                                                                        | `dir:"holiday 2024"`       |
| `similar`     | The number of versions of the file, minus one. See [Groups](#groups).                                                       | `similar:0`                |
| `set`         | The number of other files in the sets of the file. See [Sets](#sets).                                                       | `set`                      |

Rules:

- Write these names in lowercase. `Size` is a tag name, not the file size.
- Each name needs one filter. `size` alone, `size:*`, `size:~5`, and `size?number` are errors. `similar` and `set` are the exception: alone or with `*`, they mean `>0`.
- A plain value means "equal to". `type`, `extension`, and `dir` take only a plain value. `size`, `created_at`, `modified_at`, `similar`, and `set` also take `<`, `<=`, `>`, `>=`, and `=`.

### Sizes

A size is a number with an optional unit: `B`, `K` or `KB`, `M` or `MB`, `G` or `GB`, `T` or `TB`. One KB is 1024 bytes. Case does not matter, and a number without a unit counts bytes. Decimals work: `size:>1.5GB`. `size:5MB` finds only files of exactly 5 MB.

### Dates

Write a date as `YYYY-MM-DD`, for example `2024-06-01`. TagPile reads it as midnight UTC at the start of that day. Compare dates with `<`, `<=`, `>`, and `>=`. A plain date finds only the files with exactly that time, so it is not often useful.

A date with a time, such as `2024-06-01T10:30`, contains `:`, so it needs quotes. A quoted value cannot have a comparison, so in practice you compare with dates only.

### Directories

`dir:` takes a path from the library root, with `/` between the parts. It finds the files with a path in that directory or in a directory below it. Quote a path with spaces: `dir:"my docs/2024"`. `..` and drive letters are errors.

## Sort

`sort:` orders the results. It takes `size`, `created_at`, or `modified_at`. Put `-` before the name for the highest first: `sort:-size`.

- A command can be anywhere in the query, but not in parentheses.
- With several `sort:` commands, the first one decides first, and the next one orders the files that are equal.
- Files that are still equal keep a fixed order. Without `sort:`, the grid shows the files in the order that TagPile added them.
- Files without a date come last.
- The **Sort** list on the Browse page changes the `sort:` command in the search box.
- In the folder view, the sort also orders the folders: by the total size of the files in the folder, by the newest change in it, or by the oldest file in it. Without `sort:`, the folder view sorts by name.

`group_by:` is not supported yet. A query with `group_by:` gives an error.

## Groups

A file can have several paths in the library, and a merged file (a **group**) can have several versions. See [Groups](../README.md#groups-merge-detach-and-cover) in the README.

- Each file is one result. A group shows one time, with its cover.
- `type`, `extension`, `size`, `created_at`, `modified_at`, and `dir` match when any path of the file matches.
- Each term checks the paths on its own. `extension:png size:>5MB` finds a group with a small PNG and a large JPEG.
- Tags belong to the file, so they apply to all its paths and versions.
- `sort:size` uses the largest path of the file. `sort:created_at` and `sort:modified_at` use the earliest date of its paths.
- The folder view shows each path of a matching file in that folder.

## Sets

A **set** links files that are variants of one original. See [Sets](../README.md#sets) in the README.

- When two or more files of a set match, they show as one tile, at the place of the first match. A file in several such sets shows in each.
- In the folder view, a set shows when two or more of its files are in the folder. The set then holds all its matching files, also those in other folders.

## Parents and components

[Tags](server/tags.md) describes the tag model in full. For search, two rules are important:

- **Parents carry over.** When Character is a parent of Mario, `character` finds the files tagged Mario. The file holds only Mario. This works at any depth.
- **Components do not carry over.** When Overalls is a component of Mario, TagPile adds Overalls to a file at the time that you apply Mario. After that, Overalls is a separate tag on the file. `overalls` finds that file. `mario` does not find a file that has only Overalls. When the component is attributed, `overalls:mario` finds the files where Overalls came with Mario.

## Errors

When TagPile cannot read a query, it shows an error. Examples are a missing `)`, a quote without its end, a comparison without a number, `group_by:`, and a command in parentheses. A tag name that does not exist is not an error: it finds nothing.

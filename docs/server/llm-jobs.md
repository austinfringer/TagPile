# LLM jobs

Two jobs send pictures to a model:

- `llm`: a chat model picks tags through tool calls.
- `decision`: a decision model gives a probability for one yes-or-no question for each tag.

For the queue, selections, and permissions, see [jobs.md](jobs.md). For the settings routes, see [api.md](api.md). For the client side, see [../client/jobs.md](../client/jobs.md).

## Files

In `server/src/`:

| File                        | Holds                                   |
| --------------------------- | --------------------------------------- |
| `JobModules/llm.ts`         | The `llm` job                           |
| `JobModules/decision.ts`    | The `decision` job                      |
| `services/llmClient.ts`     | All HTTP calls to the endpoints         |
| `db/settings_operations.ts` | LLM settings                            |
| `routes/settings.ts`        | Settings routes and the connection test |

## Settings

The settings are JSON in `meta` under `llm_settings`, so a new field needs no migration. The server has one set of settings.

- A `PUT` without `apiKey` or without a decision field keeps the saved value.
- The API key is write-only. It must never go into a reply, job options, job status, or logs.
- The `decision` job has its own base URL and model. It uses the API key, the timeout, and the concurrent request limit of the LLM settings. So the same key goes to both endpoints.
- A job reads the settings one time, when it is created.

## Client

`createLlmClient(fetchFn)` has `chat` (`{baseUrl}/chat/completions`), `decide` (`{decisionBaseUrl}/decisions`), and `listModels` (`{baseUrl}/models`). Each call has a timeout. A halt aborts the requests of the job. A network error, a timeout, an HTTP error status, and a reply that is not JSON all throw `LlmRequestError`.

## Common behavior

- The job walks the selection from the database, one file one time. It skips files that are not images, by extension.
- The image comes from the shown location of the file, at most 256 MiB. The job turns it to JPEG, applies the EXIF rotation, and puts it on white.
- The job runs up to `maxConcurrentRequests` requests at the same time.
- A failed request counts, and the job goes on. 3 failures in a row fail the job. One good reply resets the count.
- The job never removes a tag.
- The status holds the endpoint URL and model, logs with file paths, and a review list. Each user who sees the job sees these. Lists and texts in the status are capped.

## llm job

### Options

`prompt` (the system message), `tools`, `tags` (at most 50 entries, each with an optional `hint` and `recursive`), `maxTurns` (1 to 20), `maxImageSize` (256 to 4096, default 1024), and `toolDescriptions`.

Old saved jobs still parse: with no `tools`, the job uses `add_tag`; with no `maxTurns`, it uses 1; it ignores `valueKind` on a tag.

`resolveRunTags` expands the entries. A recursive entry gives the tag and its descendants, without category tags. An entry that is not recursive gives its tag, also a category, and its hint wins. A run has at most 200 tags after the expansion. Two tags with the same name get ` (#id)` after the name. Keep `expandLlmTags` (`client/src/lib/jobs/llm/tags.ts`) in step with `resolveRunTags`.

### Messages

1. `system`: the prompt.
2. `user`: the tag data (the same data that `get_tag` gives, with hints), then the file metadata, then the image.

The tag data is the same for each file and comes first, so the endpoint can use its prompt cache.

With `maxTurns` above 1, the job sends the reply and one tool result for each call, until the model makes no call or the turn limit. The last request ends with a `user` message (`finalTurnMessage`). Do not make it a `system` message: some chat templates (Qwen in llama.cpp) reject a late system message. When a call has no id, the job makes one.

The job reads reasoning from `reasoning_content`, or from `reasoning` (Ollama, OpenRouter).

### Tools

| Tool            | Does                                                                                               |
| --------------- | -------------------------------------------------------------------------------------------------- |
| `add_tag`       | Applies any tag of the library, with an optional text, number, or tag value. Can be marked unsure. |
| `get_tag`       | Gives the data of the tags with a name or alias. Needs `maxTurns` of 2 or more.                    |
| `recommend_tag` | Records a new tag idea. It changes no data.                                                        |

A name resolves against the tags of the run first, then against the whole library: an exact match first, then a match that ignores case. A name of two tags is an error.

The writes of one reply are one transaction. A call that fails does not undo the other calls. Applying a tag again changes nothing. A call with a value adds the value again.

### Results

- Files with an unsure result go to the review list (first 500).
- Recommendations with the same name (case ignored) merge; the first description stays (first 200 names, 10 files each).
- The log keeps the last 50 requests. It has a marker in place of the image. A later turn logs only its tool results.

### How to add a tool

Change `TOOL_NAMES`, `DEFAULT_TOOL_DESCRIPTIONS`, `buildToolDefinitions`, `parseToolCalls`, `applyToolCalls`, and `toolResultText` in `llm.ts`, and the client `TOOLS` list. `GET /api/llm/tools` then gives the new tool to the job form.

## decision job

### Options

`instructions` (optional text at the start of the state), `questions` (1 to 50 entries: `tagId`, `recursive`, `text`), and `maxImageSize` (280 to 1568, default 1024).

`resolveQuestions` expands the entries. A category tag gives no question, but a recursive entry asks about its descendants. A category entry without `recursive` is an error. An entry that is not recursive wins over a recursive entry for the same tag. `{tag}` in `text` becomes the tag name. One request has at most 200 questions. Each question also carries the name, aliases, and wiki of the tag. Keep `expandQuestions` (`client/src/lib/jobs/decision/questions.ts`) in step with `resolveQuestions`.

### Request and verdicts

One request for each file holds the state (instructions, file metadata, image) and one question of type `noul` for each tag, with the key `tag_<id>`. The job does not ask about a tag that the file has. When no question stays, it sends no request.

The model (Jev) takes only PNG or JPEG: each side 256 to 1568 pixels, and at least 78,400 pixels in total. `jevCanvasSize` keeps each side from 280 to 1568. It makes a small image larger, and adds white space to a long, thin image.

| Answer                                 | Verdict     | Result             |
| -------------------------------------- | ----------- | ------------------ |
| At or above `applyThreshold`           | `applied`   | The tag is applied |
| At or above `uncertainThreshold`       | `uncertain` | File for review    |
| Below                                  | `rejected`  | None               |
| A refusal                              | `refused`   | None               |
| No answer, or not a number from 0 to 1 | `invalid`   | None               |

The log keeps the last 100 files.

## Tests

`JobModules/llm.test.ts`, `JobModules/decision.test.ts`, `routes/settings.test.ts`. `createServices(db, previewsDb, { fetch })` takes a fake `fetch`. The job modules also take a fake image loader.

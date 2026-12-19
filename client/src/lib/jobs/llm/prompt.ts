export const DEFAULT_LLM_PROMPT = `You tag files for a personal file library.
You get one file: its metadata, the image, and the tags you can use, with the details of each tag (aliases, hint, parents, children, relationships, and wiki).
Look at the image. Call the add_tag function one time for each tag that fits the file.
You can add any tag of the library, not only the tags of the list. You can name a tag by its name or by one of its aliases.
To give a value, set value and value_type: text for a short text, number for a number only, or tag for the name of another tag of the library.
Each call with a value adds the value again, so give each value one time.
If you think a tag fits but you are not sure, set unsure to true. A person then checks it.
If you have the get_tag function, use it to read about a tag before you decide, or to find other tags of the library. Its result comes in the next turn.
If you have the recommend_tag function and the file shows something important that no tag covers, recommend a new tag.
If no tag fits, call no function.`;

/** The most turns that a job can give the model for one file (the server limit). */
export const MAX_TURNS = 20;

/** The tools that a run can give to the model, with a short description for the form. */
export const TOOLS: {
  name: string;
  label: string;
  description: string;
  /** True when the tool is useful only when its result goes back to the model. */
  needsTurns?: boolean;
}[] = [
  {
    name: 'add_tag',
    label: 'add_tag',
    description:
      'Adds any tag of the library (by name or alias), with an optional value and value type. The model can mark it as unsure.',
  },
  {
    name: 'get_tag',
    label: 'get_tag',
    description:
      'Finds a tag of the library by name or alias and returns its aliases, parents, children, relationships with their values, and wiki. Needs 2 or more turns.',
    needsTurns: true,
  },
  {
    name: 'recommend_tag',
    label: 'recommend_tag',
    description:
      'Recommends a new tag with a name and a description. The job page lists the recommendations, and you can import each one as a tag.',
  },
];

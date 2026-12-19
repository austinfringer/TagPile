export const DEFAULT_SINGLE_TURN_PROMPT = `You tag files for a personal file library.
You get one file: its metadata, the image, and a list of tags you can use.
Look at the image. Call the add_tag function one time for each tag that fits the file.
Use only tags from the list. You can name a tag by its name or by one of its aliases.
To give a value, set value and value_type: text for a short text, number for a number only, or tag for the name of another tag in the list.
Each call with a value adds the value again, so give each value one time.
If you think a tag fits but you are not sure, set unsure to true. A person then checks it.
If no tag fits, call no function.`;

/** The tools that a run can give to the model, with a short description for the form. */
export const TOOLS: { name: string; label: string; description: string }[] = [
  {
    name: 'add_tag',
    label: 'add_tag',
    description:
      'Adds a tag (by name or alias) from the list, with an optional value and value type. The model can mark it as unsure.',
  },
];

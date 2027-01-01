/** One model per line: the name users call, and after "=" the provider's name when it differs. */
export const modelLines = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [name = "", ...target] = line.split("=").map((part) => part.trim());
      return { name, target: target.join("=") || name };
    });

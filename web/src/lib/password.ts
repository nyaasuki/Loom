/** LiteLLM's default password policy. The server still has the last word. */

const groups = ["ABCDEFGHJKLMNPQRSTUVWXYZ", "abcdefghijkmnpqrstuvwxyz", "23456789", "!@#$%^&*-_"] as const;

export const passwordRules = [
  { text: "至少 12 位", test: (password: string) => password.length >= 12 },
  { text: "大写字母", test: (password: string) => /[A-Z]/.test(password) },
  { text: "小写字母", test: (password: string) => /[a-z]/.test(password) },
  { text: "数字", test: (password: string) => /\d/.test(password) },
  { text: "符号", test: (password: string) => /[^A-Za-z0-9]/.test(password) },
] as const;

export const isStrongPassword = (password: string) => passwordRules.every(({ test }) => test(password));

function pick(alphabet: string): string {
  const limit = 256 - (256 % alphabet.length);
  for (;;) {
    const [byte = 0] = crypto.getRandomValues(new Uint8Array(1));
    if (byte < limit) return alphabet.charAt(byte % alphabet.length);
  }
}

export function generatePassword(length = 16): string {
  const all = groups.join("");
  for (;;) {
    const password = Array.from({ length }, () => pick(all)).join("");
    if (isStrongPassword(password)) return password;
  }
}

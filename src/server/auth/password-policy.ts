export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 200;
export const PASSWORD_POLICY = "Use at least 8 characters.";

export function validPassword(value: string) {
  return value.length >= PASSWORD_MIN && value.length <= PASSWORD_MAX;
}

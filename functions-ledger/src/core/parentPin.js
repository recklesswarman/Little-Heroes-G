/** Why a new parent PIN can't be used, or "" when it can. A family's old easy PIN keeps working. */
export function parentPinProblem(pin) {
  if (!/^\d{4,8}$/.test(pin)) return "Use 4 to 8 digits.";
  return /^(\d)\1+$/.test(pin) || "0123456789 9876543210".includes(pin) ? "Too easy to guess, like 1111 or 1234." : "";
}

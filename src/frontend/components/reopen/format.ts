/** Whether a reopen reason draft contains non-whitespace text. */
export const canSubmitReopen = (reason: string): boolean => reason.trim().length > 0;

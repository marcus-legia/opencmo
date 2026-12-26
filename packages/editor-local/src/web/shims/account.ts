/** No account on this computer: no credits to show, no plan to check. */
const account = { credits: null, plan: "local", userId: null, email: null, pending: false, refreshAccount: () => undefined };
export const useShellAccount = () => account;

/** Stand-in for the Supabase client and error reporting: nothing is generated in the cloud, so its channel stays silent. */
const channel = { on: () => channel, subscribe: () => channel };
export const createClient = () => ({ channel: () => channel, removeChannel: () => undefined });
export const reportClientError = () => undefined;

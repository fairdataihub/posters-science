import { redactUrl } from "../utils/redactUrl";

// OAuth callbacks carry codes in the query string: keep them out of the logs.
export default defineEventHandler((event) => {
  console.log("New request: " + redactUrl(event.node.req.url));
});

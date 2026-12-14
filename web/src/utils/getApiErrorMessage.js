// Turns an RTK Query / fetchBaseQuery error into a short, human-readable message.
// It never fakes success and never echoes huge HTML error pages.
export function getApiErrorMessage(error, fallback = "Something went wrong") {
  if (!error) return fallback;
  switch (error.status) {
    case "FETCH_ERROR": return "Network error: could not reach the server. Is it running?";
    case "TIMEOUT_ERROR": return "The request timed out. Please try again.";
    case "PARSING_ERROR": return `Unexpected server response (HTTP ${error.originalStatus}).`;
    default: break;
  }
  const data = error.data;
  const fromData =
    (typeof data === "string" && data) ||
    data?.message ||
    data?.error?.message ||
    (typeof data?.error === "string" && data.error) ||
    data?.errors?.[0]?.message;
  if (typeof fromData === "string" && fromData.length <= 300) return fromData;
  if (typeof error.error === "string" && error.error) return error.error; // CUSTOM_ERROR
  if (typeof error.status === "number") return `Request failed (HTTP ${error.status}).`;
  return error.message || fallback;
}

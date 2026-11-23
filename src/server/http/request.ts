// Reading requests (query, form, JSON, multipart) and answering errors.
import type { FastifyReply, FastifyRequest } from "fastify";
import { dict } from "../lib/dict.ts";
import { attempt } from "../lib/errors.ts";

// Route convention: a page with a form handles both methods in one route (GET shows
// it, POST handles it and re-renders it with the error). create-table and open-database
// use handlePost; login checks isPost itself, query-database just runs the posted SQL.
// Pure actions without a page of their own are wrapped in postOnly and always
// redirect or answer JSON.

/**
 * Wraps a route so it only answers POST; other methods get 405 (see errorResponse).
 * Generic over the route's props and `this` (the request context), which are passed on
 * unchanged; only `request` and `reply` are read.
 */
export function postOnly<
  Props extends { request: FastifyRequest; reply: FastifyReply },
  Context,
  Result,
>(handler: (this: Context, props: Props) => Result) {
  return function (this: Context, props: Props) {
    if (!isPost(props.request)) {
      return errorResponse(props.request, props.reply, 405, "Method not allowed");
    }
    return handler.call(this, props);
  };
}

/**
 * An error response: JSON {"error": …} for scripts that asked for JSON (see wantsJson),
 * plain text otherwise.
 */
export function errorResponse(
  request: FastifyRequest,
  reply: FastifyReply,
  status: number,
  error: string,
) {
  if (wantsJson(request)) {
    return jsonError(reply, status, error);
  }
  reply.status(status).type("text/plain; charset=utf-8");
  return error;
}

/** True if the client (a script using fetch) asked for JSON instead of HTML. */
export function wantsJson(request: FastifyRequest) {
  return String(request.headers.accept ?? "").includes("application/json");
}

/**
 * An error response {"error": …} for scripts. Returned as a string with a JSON
 * content type: Jeasx treats an object returned by a guard as props for the next route.
 */
export function jsonError(reply: FastifyReply, status: number, error: string) {
  reply.status(status).type("application/json");
  return JSON.stringify({ error });
}

/** True for a form submission. Pages that both show and handle a form check this. */
export function isPost(request: FastifyRequest) {
  return request.method === "POST";
}

/**
 * Handles a form page's submission (see the route convention above): on POST, runs
 * `action`, which answers with a redirect. Returns that `response`, or the `error`
 * message if `action` throws, for the page to show next to its form. Does nothing on GET.
 */
export function handlePost<T>(
  request: FastifyRequest,
  action: () => T,
): { response?: T; error: string } {
  if (!isPost(request)) {
    return { error: "" };
  }
  const { value: response, error } = attempt<T | undefined>(action, undefined);
  return { response, error };
}

/**
 * The query string parameters of a request, as plain strings: a repeated
 * parameter (?a=1&a=2, which Fastify parses as an array) keeps its last value,
 * like repeated form fields do.
 */
export function queryParams(request: FastifyRequest): Record<string, string> {
  const params = dict<string>();
  for (const [name, value] of Object.entries((request.query ?? {}) as Record<string, unknown>)) {
    params[name] = String((Array.isArray(value) ? value.at(-1) : value) ?? "");
  }
  return params;
}

/**
 * The form fields of a POST form submission (urlencoded, so every value is a string);
 * an empty object for other methods. JSON requests use jsonBody instead.
 */
export function formBody(request: FastifyRequest): Record<string, string> {
  const body = request.body;
  return (isPost(request) && !(body instanceof FormData) ? (body ?? {}) : {}) as Record<
    string,
    string
  >;
}

/** The fields of a JSON request body, whose values may be of any JSON type. */
export function jsonBody(request: FastifyRequest): Record<string, unknown> {
  const body = request.body;
  return typeof body === "object" &&
    body !== null &&
    !Array.isArray(body) &&
    !(body instanceof FormData)
    ? (body as Record<string, unknown>)
    : {};
}

/**
 * Reads a multipart request (parsed into FormData, see jeasx.config.js):
 * text fields as strings, chosen files as bytes. A file input left empty arrives as an
 * empty string field, which form readers ignore like any other empty value.
 */
async function readMultipart(form: FormData) {
  const fields = dict<string>();
  const files = dict<Uint8Array>();
  for (const [name, value] of form) {
    if (typeof value === "string") {
      fields[name] = value;
    } else {
      files[name] = new Uint8Array(await value.arrayBuffer());
    }
  }
  return { fields, files };
}

/** Whether the request was sent as multipart/form-data. */
export function isMultipart(request: FastifyRequest): boolean {
  return request.body instanceof FormData;
}

/** Form fields and uploaded files of a POST request, multipart or not. */
export async function readForm(request: FastifyRequest) {
  return request.body instanceof FormData
    ? readMultipart(request.body)
    : { fields: formBody(request), files: {} as Record<string, Uint8Array> };
}

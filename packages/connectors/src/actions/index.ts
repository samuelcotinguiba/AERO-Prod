/**
 * Actions with human approval (Parte 6c). `@aero/connectors/actions` is server only (it can load the AWS and
 * Oracle SDKs); the web app imports `@aero/connectors/actions/catalog`, which is plain data.
 */
export * from "./catalog";
export * from "./execute";

/** The parts of an OpenAPI file that the pages show. Each object can also be a { $ref }. */
export type Ref<T> = T | { $ref: string }

export type SchemaObject = {
  type?: string | string[]
  title?: string
  description?: string
  format?: string
  nullable?: boolean
  enum?: unknown[]
  const?: unknown
  default?: unknown
  example?: unknown
  examples?: unknown[]
  deprecated?: boolean
  readOnly?: boolean
  writeOnly?: boolean
  properties?: Record<string, Schema>
  required?: string[]
  additionalProperties?: Schema
  items?: Schema
  allOf?: Schema[]
  oneOf?: Schema[]
  anyOf?: Schema[]
  minimum?: number
  maximum?: number
  minLength?: number
  maxLength?: number
  minItems?: number
  maxItems?: number
  pattern?: string
}

export type Schema = boolean | Ref<SchemaObject>

export type Example = { value?: unknown }

export type Media = { schema?: Schema; example?: unknown; examples?: Record<string, Ref<Example>> }

export type Parameter = Media & {
  name: string
  in: 'path' | 'query' | 'header' | 'cookie'
  description?: string
  required?: boolean
  deprecated?: boolean
  content?: Record<string, Media>
}

export type RequestBody = { description?: string; required?: boolean; content?: Record<string, Media> }

export type ResponseObject = { description?: string; headers?: Record<string, Ref<Omit<Parameter, 'name' | 'in'>>>; content?: Record<string, Media> }

export type SecurityScheme = { type: string; description?: string; name?: string; in?: string; scheme?: string }

export type Security = Array<Record<string, string[]>>

export type Server = { url: string; description?: string; variables?: Record<string, { default: string }> }

export type Tag = { name: string; description?: string; 'x-displayName'?: string }

export type OperationObject = {
  operationId?: string
  summary?: string
  description?: string
  tags?: string[]
  deprecated?: boolean
  parameters?: Array<Ref<Parameter>>
  requestBody?: Ref<RequestBody>
  responses?: Record<string, Ref<ResponseObject>>
  security?: Security
  servers?: Server[]
  'x-internal'?: boolean
  'x-codeSamples'?: Array<{ lang: string; label?: string; source: string }>
}

export type PathItem = Partial<Record<Method, OperationObject>> & { parameters?: Array<Ref<Parameter>>; servers?: Server[]; 'x-internal'?: boolean }

export type Spec = {
  openapi: string
  info: { title: string; version: string; description?: string }
  servers?: Server[]
  tags?: Tag[]
  security?: Security
  paths?: Record<string, Ref<PathItem>>
  components?: { securitySchemes?: Record<string, Ref<SecurityScheme>>; schemas?: Record<string, Schema> }
}

export const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace', 'query'] as const

export type Method = (typeof METHODS)[number]

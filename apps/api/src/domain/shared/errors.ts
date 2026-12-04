export abstract class DomainError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly details?: unknown;

  protected constructor(
    code: string,
    message: string,
    statusCode: number,
    details?: unknown,
  ) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export class ValidationDomainError extends DomainError {
  constructor(message: string, details?: unknown) {
    super('VALIDATION_ERROR', message, 400, details);
  }
}

export class RouteNotFoundError extends DomainError {
  constructor(message = '指定された条件でルートを生成できませんでした') {
    super('ROUTE_NOT_FOUND', message, 404);
  }
}

export class ExternalServiceError extends DomainError {
  constructor(serviceName: string, message: string, details?: unknown) {
    super('EXTERNAL_SERVICE_ERROR', `${serviceName}: ${message}`, 502, details);
  }
}

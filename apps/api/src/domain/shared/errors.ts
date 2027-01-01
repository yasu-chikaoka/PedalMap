export type DomainErrorCode =
  'VALIDATION_ERROR' | 'ROUTE_NOT_FOUND' | 'EXTERNAL_SERVICE_ERROR';

export abstract class DomainError extends Error {
  public readonly code: DomainErrorCode;
  public readonly details?: unknown;

  protected constructor(
    code: DomainErrorCode,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.details = details;
  }
}

export class ValidationDomainError extends DomainError {
  constructor(message: string, details?: unknown) {
    super('VALIDATION_ERROR', message, details);
  }
}

export class RouteNotFoundError extends DomainError {
  constructor(message = '指定された条件でルートを生成できませんでした') {
    super('ROUTE_NOT_FOUND', message);
  }
}

export class ExternalServiceError extends DomainError {
  constructor(serviceName: string, message: string, details?: unknown) {
    super('EXTERNAL_SERVICE_ERROR', `${serviceName}: ${message}`, details);
  }
}

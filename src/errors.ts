export class AppError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: unknown) {
    super('validation_error', message, 400, details);
  }
}
export class AuthenticationError extends AppError {
  constructor(message = 'Authentication required') {
    super('unauthenticated', message, 401);
  }
}
export class ForbiddenError extends AppError {
  constructor(message = 'Not allowed for this role') {
    super('forbidden', message, 403);
  }
}
export class NotFoundError extends AppError {
  constructor(what: string) {
    super('not_found', `${what} not found`, 404);
  }
}
export class ConflictError extends AppError {
  constructor(code: string, message: string, details?: unknown) {
    super(code, message, 409, details);
  }
}
export class UnprocessableError extends AppError {
  constructor(code: string, message: string, details?: unknown) {
    super(code, message, 422, details);
  }
}

export class MigrationChecksumError extends Error {
  constructor(public readonly filename: string) {
    super(`Migration ${filename} was changed after it was applied`);
    this.name = 'MigrationChecksumError';
  }
}

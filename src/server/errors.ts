// El texto de un error puede cambiar o traducirse: lo que el programa decida según el error, que lo decida por el código.
export type ErrorCode = 'client_id_reused' | 'not_own';

export class RequestError extends Error {
  readonly statusCode: number;
  readonly code: ErrorCode | undefined;

  constructor(statusCode: number, message: string, code?: ErrorCode) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

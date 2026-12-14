export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message?: string,
  ) {
    super(message ?? code);
  }
}

export const err = (status: number, code: string, message?: string) => new ApiError(status, code, message);

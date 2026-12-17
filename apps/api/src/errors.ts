export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const notFound = (what = "Resource") => new AppError(404, "NOT_FOUND", `${what} not found`);
export const forbidden = (message = "You do not have permission to do that") => new AppError(403, "FORBIDDEN", message);
export const rule = (code: string, message: string) => new AppError(422, code, message);
export const conflict = (code: string, message: string) => new AppError(409, code, message);

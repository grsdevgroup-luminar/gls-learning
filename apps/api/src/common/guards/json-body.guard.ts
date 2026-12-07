import { CanActivate, ExecutionContext, Injectable, UnsupportedMediaTypeException } from "@nestjs/common";
import type { Request } from "express";

/**
 * CSRF defence for sensitive cookie-authenticated mutations. Auth cookies are
 * `SameSite=None` in production, so a third-party page can make a logged-in
 * admin's browser send a plain HTML form (urlencoded / multipart / text) to
 * the API. Requiring `application/json` blocks that: a cross-site JSON
 * request needs a CORS preflight, which only WEB_ORIGIN passes.
 */
@Injectable()
export class JsonBodyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    if (!req.is("application/json")) {
      throw new UnsupportedMediaTypeException("This request must be sent as JSON.");
    }
    return true;
  }
}

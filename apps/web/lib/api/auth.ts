import type {
  AuthTokensDto,
  AuthUserDto,
  DeliveryPartnerSignupInput,
  InstructorSignupInput,
  LoginInput,
  OrganizationSignupInput,
  RegisterInput,
  RequestOtpInput,
  RequestOtpResultDto,
  UpdateProfileInput,
} from "@grslearning/shared";
import { apiFetch } from "./client";

export const authApi = {
  requestOtp: (input: RequestOtpInput) =>
    apiFetch<RequestOtpResultDto>("/auth/otp", { method: "POST", body: input }),

  login: (input: LoginInput) =>
    apiFetch<AuthTokensDto>("/auth/login", { method: "POST", body: input }),

  register: (input: RegisterInput) =>
    apiFetch<AuthTokensDto>("/auth/register", { method: "POST", body: input }),

  registerInstructor: (input: InstructorSignupInput) =>
    apiFetch<AuthTokensDto>("/auth/register-instructor", { method: "POST", body: input }),

  registerDeliveryPartner: (input: DeliveryPartnerSignupInput) =>
    apiFetch<AuthTokensDto>("/auth/register-delivery-partner", { method: "POST", body: input }),

  /** No session: the account is created when an admin approves. */
  registerOrganization: (input: OrganizationSignupInput) =>
    apiFetch<{ ok: true }>("/auth/register-organization", { method: "POST", body: input }),

  logout: () => apiFetch<{ ok: true }>("/auth/logout", { method: "POST" }),

  me: () => apiFetch<AuthUserDto>("/auth/me"),

  updateProfile: (input: UpdateProfileInput) =>
    apiFetch<AuthUserDto>("/auth/me/profile", { method: "PATCH", body: input }),
};

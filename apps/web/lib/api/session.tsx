"use client";

import { createContext, useContext, type ReactNode } from "react";
import {
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type {
  AuthUserDto,
  DeliveryPartnerSignupInput,
  InstructorSignupInput,
  LoginInput,
  RegisterInput,
  UserRole,
} from "@grslearning/shared";
import { authApi } from "./auth";
import { api } from "./endpoints";
import { ApiError, getApiErrorMessage } from "./errors";

export const SESSION_QUERY_KEY = ["session", "me"] as const;

interface SessionValue {
  user: AuthUserDto | null;
  role: UserRole | "GUEST";
  isLoading: boolean;
  isAuthenticated: boolean;
}

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const { data, isLoading } = useQuery({
    queryKey: SESSION_QUERY_KEY,
    queryFn: async () => {
      try {
        return await authApi.me();
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return null;
        throw err;
      }
    },
    // No initialData: `null` counts as cached data to react-query, which (with
    // staleTime) suppressed the mount fetch entirely — every hard load rendered
    // a signed-in user as a guest until something else invalidated the key.
    staleTime: 60_000,
  });

  const user = data ?? null;
  const value: SessionValue = {
    user,
    role: user?.role ?? "GUEST",
    isLoading,
    isAuthenticated: !!user,
  };

  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  );
}

export function useSession(): SessionValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession must be used within SessionProvider");
  return ctx;
}

// ── auth mutations ─────────────────────────────────────────────────────────
export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: LoginInput) => authApi.login(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: SESSION_QUERY_KEY }),
  });
}

export function useRegister() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: RegisterInput) => authApi.register(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: SESSION_QUERY_KEY }),
  });
}

export function useRegisterInstructor() {
  const qc = useQueryClient();
  return useMutation({
    // Keep the signup form mounted until the selected CV has been attached.
    mutationFn: async ({ input, cvFile }: { input: InstructorSignupInput; cvFile: File | null }) => {
      await authApi.registerInstructor(input);
      if (!cvFile) return { cvUploadError: null };

      let uploadedKey: string | null = null;
      try {
        const uploaded = await api.uploadInstructorCv(cvFile);
        uploadedKey = uploaded.key;
        await api.attachInstructorCv({
          cvKey: uploaded.key,
          cvName: uploaded.name,
          cvSizeLabel: uploaded.sizeLabel,
        });
        return { cvUploadError: null };
      } catch (error) {
        if (uploadedKey) {
          await api.deleteInstructorCv(uploadedKey).catch(() => undefined);
        }
        return { cvUploadError: getApiErrorMessage(error) };
      }
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: SESSION_QUERY_KEY }),
  });
}

export function useRegisterDeliveryPartner() {
  const qc = useQueryClient();
  return useMutation({
    // Finish uploads before publishing the new session. Otherwise the signup
    // form unmounts as soon as /auth/me sees the new account.
    mutationFn: async ({ input, documents }: {
      input: DeliveryPartnerSignupInput;
      documents: { title: string; file: File }[];
    }) => {
      await authApi.registerDeliveryPartner(input);
      const failed: { title: string; message: string }[] = [];
      for (const document of documents) {
        try {
          await api.uploadPartnerDocument(document.title, document.file);
        } catch (error) {
          failed.push({ title: document.title, message: error instanceof Error ? error.message : "Upload failed" });
        }
      }
      return { failed };
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["me", "delivery-partner", "application"] });
      void qc.invalidateQueries({ queryKey: SESSION_QUERY_KEY });
    },
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => authApi.logout(),
    onSuccess: () => {
      qc.setQueryData(SESSION_QUERY_KEY, null);
      qc.clear();
    },
  });
}

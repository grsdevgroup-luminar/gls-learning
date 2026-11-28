"use client";

import {
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { MAX_PAGE_SIZE } from "@grslearning/shared";
import type {
  AutomationRuleDto,
  CheckoutQuoteInput,
  CreateCommentInput,
  CreateReviewInput,
  PatchCouponInput,
  QuizAttemptInput,
  UpdatePlatformSettingsInput,
  UpsertAutomationRuleInput,
  UpsertCouponInput,
  UpsertEmailTemplateInput,
  PreviewEmailTemplateInput,
  UpdateLearningPreferencesInput,
} from "@grslearning/shared";
import { api, partnerApi } from "./endpoints";
import { cleanParams, qk } from "./query-keys";
import { useSession } from "./session";

// Re-exported for existing importers — the canonical definition lives in
// query-keys.ts (no "use client") so Server Components can also use it when
// prefetching, which a plain export from this "use client" file can't do:
// importing a "use client" module's non-component exports into a Server
// Component gets you an opaque client reference, not the callable function.
export { qk };

// ── catalog ──────────────────────────────────────────────────────────────
export const useCourses = (params: Record<string, string | string[] | number | undefined>) => {
  const cleanedParams = cleanParams(params);
  const { user, isLoading: sessionLoading } = useSession();
  return useQuery({
    queryKey: qk.courses(cleanedParams, user?.id ?? "public"),
    enabled: !sessionLoading,
    queryFn: () => api.courses(cleanedParams),
    staleTime: 30_000,
  });
};

/** The full published catalog at once — used wherever a page needs to look up
 *  courses by id/slug from an already-fetched list (store, cart) rather than
 *  paginated browsing (that's `useCourses`). The cache is shared per viewer so
 *  authenticated organization members receive their assigned private courses. */
export const useCatalog = () => {
  const { user, isLoading: sessionLoading } = useSession();
  const params = { pageSize: MAX_PAGE_SIZE };

  return useQuery({
    // Organization-assigned private courses are viewer-specific. Keeping the
    // viewer in the key prevents an anonymous catalog from being reused after
    // a learner signs in.
    queryKey: qk.courses(params, user?.id ?? "public"),
    queryFn: () => api.courses(params),
    enabled: !sessionLoading,
    staleTime: 60_000,
  });
};

export const useCourse = (slug: string) =>
  useQuery({ queryKey: qk.course(slug), queryFn: () => api.course(slug) });

export const useLearningCourse = (courseId: string | undefined, enabled = true) =>
  useQuery({
    queryKey: ["learning-course", courseId],
    queryFn: () => api.learningCourse(courseId as string),
    enabled: enabled && !!courseId,
    // Lesson access and signed slide URLs can change while this page is cached.
    refetchOnMount: "always",
  });

/** Course categories from the API. Rarely change, so cache them for the session. */
export const useCategories = () =>
  useQuery({
    queryKey: qk.categories,
    queryFn: api.categories,
    staleTime: 60 * 60 * 1000,
  });

export function useProposeCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => api.proposeCategory(name),
    onSuccess: (category) => {
      if (category.status === "ACTIVE") {
        qc.setQueryData<string[]>(qk.categories, (current = []) =>
          current.includes(category.name) ? current : [...current, category.name].sort(),
        );
      }
      void qc.invalidateQueries({ queryKey: qk.categories });
      void qc.invalidateQueries({ queryKey: qk.adminCategories });
    },
  });
}

export const useRecommendedCourses = (limit = 8, enabled = true) =>
  useQuery({
    queryKey: qk.recommendations(limit),
    queryFn: () => api.recommendations(limit),
    enabled,
  });

export const useCoursePreferences = () =>
  useQuery({
    queryKey: qk.coursePreferences,
    queryFn: api.coursePreferences,
  });

export function useSaveCoursePreferences() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateLearningPreferencesInput) =>
      api.updateCoursePreferences(input),
    onSuccess: (preferences) => {
      qc.setQueryData(qk.coursePreferences, preferences);
      void qc.invalidateQueries({ queryKey: ["me", "recommendations"] });
    },
  });
}

// ── enrollment / progress ─────────────────────────────────────────────────
export const useMyEnrollments = () =>
  useQuery({ queryKey: qk.enrollments, queryFn: api.myEnrollments });

/** Courses a delivery partner has granted the current user access to —
 *  rendered as its own section on the main dashboard (see DashboardClient). */
export const useMyGrantedCourses = () =>
  useQuery({ queryKey: qk.grantedCourses, queryFn: partnerApi.grantedCourses });

export const useActivity = (period: "daily" | "weekly" | "monthly") =>
  useQuery({ queryKey: qk.activity(period), queryFn: () => api.myActivity(period) });

export const useProgress = (courseId: string, enabled = true) =>
  useQuery({
    queryKey: qk.progress(courseId),
    queryFn: () => api.progress(courseId),
    enabled,
  });

export function useToggleLesson(courseId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (lessonId: string) => api.toggleLesson(courseId, lessonId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.progress(courseId) });
      qc.invalidateQueries({ queryKey: qk.enrollments });
      qc.invalidateQueries({ queryKey: ["learning-course", courseId] });
    },
  });
}

export function useEnrollFree() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (courseId: string) => api.enrollFree(courseId),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.enrollments }),
  });
}

// ── quiz ─────────────────────────────────────────────────────────────────
export const useQuiz = (lessonId: string) =>
  useQuery({ queryKey: qk.quiz(lessonId), queryFn: () => api.quiz(lessonId) });

export function useSubmitQuiz(lessonId: string, courseId?: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: QuizAttemptInput) => api.submitQuiz(lessonId, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.quizResult(lessonId) });
      if (courseId) {
        qc.invalidateQueries({ queryKey: qk.progress(courseId) });
        qc.invalidateQueries({ queryKey: ["learning-course", courseId] });
      }
    },
  });
}

// ── commerce ──────────────────────────────────────────────────────────────
export function useQuote() {
  return useMutation({ mutationFn: (body: CheckoutQuoteInput) => api.quote(body) });
}

export const useMyOrders = (
  params: { q?: string; page: number; pageSize: number },
) =>
  useQuery({
    queryKey: qk.orders(params),
    queryFn: () => api.myOrders(params),
    placeholderData: (prev) => prev,
  });

export const useMyOrderStats = () =>
  useQuery({ queryKey: qk.myOrderStats, queryFn: api.myOrderStats });

export const useMyCreditBalances = () =>
  useQuery({ queryKey: qk.creditBalances, queryFn: api.myCreditBalances });

export const useMyCreditHistory = (params: { page: number; pageSize: number }) =>
  useQuery({
    queryKey: qk.creditHistory(params),
    queryFn: () => api.myCreditHistory(params),
    placeholderData: (prev) => prev,
  });

// ── notifications ───────────────────────────────────────────────────────────
/** Ambient bell badge — cheap endpoint, polled slowly forever. Not "instant";
 *  see the checkout success page for the one screen that needs that instead. */
export const useUnreadNotificationCount = () => {
  const { isAuthenticated } = useSession();
  return useQuery({
    queryKey: qk.unreadNotificationCount,
    queryFn: api.unreadNotificationCount,
    refetchInterval: 25_000,
    enabled: isAuthenticated,
  });
};

export const useNotifications = (
  params: { page: number; pageSize: number },
  enabled = true,
) => {
  const { isAuthenticated } = useSession();
  return useQuery({
    queryKey: qk.notifications(params),
    queryFn: () => api.myNotifications(params),
    enabled: enabled && isAuthenticated,
    // Matches useUnreadNotificationCount's poll cadence so the bell badge and
    // the panel list can't visibly disagree (badge fresh, list stale).
    refetchInterval: 25_000,
    placeholderData: (prev) => prev,
  });
};

export function useMarkNotificationRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.markNotificationRead(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["notifications"] });
    },
  });
}

export function useMarkAllNotificationsRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: api.markAllNotificationsRead,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["notifications"] });
    },
  });
}

// ── reviews ───────────────────────────────────────────────────────────────
export const useCourseReviews = (courseId: string, page = 1) =>
  useQuery({
    queryKey: [...qk.reviews(courseId), page],
    queryFn: () => api.courseReviews(courseId, page),
  });

export function useSubmitReview(courseId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateReviewInput) => api.submitReview(courseId, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.myReview(courseId) });
      qc.invalidateQueries({ queryKey: qk.reviews(courseId) });
    },
  });
}

// ── certificates ──────────────────────────────────────────────────────────
export const useMyCertificates = () =>
  useQuery({ queryKey: qk.certificates, queryFn: api.myCertificates });

// ── admin ─────────────────────────────────────────────────────────────────
export const useAdminOverview = () =>
  useQuery({ queryKey: qk.adminOverview, queryFn: api.adminOverview });

export const useAdminStudents = (params: Record<string, string | number | undefined> = {}) =>
  useQuery({ queryKey: qk.adminStudents(params), queryFn: () => api.adminStudents(params) });

export const useAdminOrders = (params: Record<string, string | number | undefined> = {}) =>
  useQuery({ queryKey: qk.adminOrders(params), queryFn: () => api.adminOrders(params) });

// ── comments ──────────────────────────────────────────────────────────────
export const useCourseComments = (courseId: string) =>
  useQuery({
    queryKey: qk.comments(courseId),
    queryFn: () => api.courseComments(courseId),
  });

export function usePostComment(courseId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateCommentInput) => api.postComment(courseId, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.comments(courseId) }),
  });
}

// ── platform settings ─────────────────────────────────────────────────────
export const useAdminSettings = () =>
  useQuery({ queryKey: qk.adminSettings, queryFn: api.adminSettings });

export function useUpdateSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdatePlatformSettingsInput) => api.adminUpdateSettings(input),
    onSuccess: (s) => qc.setQueryData(qk.adminSettings, s),
  });
}

// ── marketing automation ──────────────────────────────────────────────────
export const useAutomationSchedule = () =>
  useQuery({ queryKey: qk.automationSchedule, queryFn: api.adminAutomationSchedule });

export const useAutomationRules = () =>
  useQuery({ queryKey: qk.automationRules, queryFn: api.adminAutomationRules });

export const useReminderLogs = () =>
  useQuery({ queryKey: qk.reminderLogs, queryFn: api.adminReminderLogs });

function useRuleMutation<TArgs, TData>(fn: (args: TArgs) => Promise<TData>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.automationRules }),
  });
}

export const useCreateAutomationRule = () =>
  useRuleMutation((input: UpsertAutomationRuleInput) => api.adminCreateAutomationRule(input));

/** The API's PATCH takes a full rule body, so callers send the whole rule. */
export const useUpdateAutomationRule = () =>
  useRuleMutation(({ id, ...input }: UpsertAutomationRuleInput & { id: string }) =>
    api.adminUpdateAutomationRule(id, input),
  );

export const useDeleteAutomationRule = () =>
  useRuleMutation((id: string) => api.adminDeleteAutomationRule(id));

/** Body the PATCH expects, derived from an existing rule. */
export const ruleToInput = (r: AutomationRuleDto): UpsertAutomationRuleInput =>
  ({
    name: r.name,
    trigger: r.trigger,
    params: r.params,
    channels: r.channels,
    template: r.template,
    active: r.active,
    cooldownHours: r.cooldownHours,
  }) as UpsertAutomationRuleInput;

// ── email templates ──────────────────────────────────────────────────────
export const useEmailTemplates = () =>
  useQuery({ queryKey: qk.emailTemplates, queryFn: api.adminEmailTemplates });

export function useUpdateEmailTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ key, ...input }: UpsertEmailTemplateInput & { key: string }) =>
      api.adminUpdateEmailTemplate(key, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.emailTemplates }),
  });
}

export function useResetEmailTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (key: string) => api.adminResetEmailTemplate(key),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.emailTemplates }),
  });
}

export const usePreviewEmailTemplate = () =>
  useMutation({
    mutationFn: ({ key, ...draft }: { key: string } & PreviewEmailTemplateInput) =>
      api.adminPreviewEmailTemplate(key, draft),
  });

export const useSendTestEmail = () =>
  useMutation({ mutationFn: (key: string) => api.adminSendTestEmail(key) });

// ── coupons ───────────────────────────────────────────────────────────────
export const useFeaturedCoupon = () =>
  useQuery({ queryKey: qk.featuredCoupon, queryFn: api.featuredCoupon });

export const useAdminCoupons = (params: Record<string, string | number | undefined> = {}) =>
  useQuery({ queryKey: qk.adminCoupons(params), queryFn: () => api.adminCoupons(params) });

/** Any coupon write can change which one is promoted, so both the admin table
 *  and the public banner are refetched. */
function useCouponMutation<TArgs, TData>(fn: (args: TArgs) => Promise<TData>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.adminCoupons() });
      void qc.invalidateQueries({ queryKey: qk.featuredCoupon });
    },
  });
}

export const useUpsertCoupon = () =>
  useCouponMutation((input: UpsertCouponInput) => api.adminUpsertCoupon(input));

export const usePatchCoupon = () =>
  useCouponMutation(({ code, ...input }: PatchCouponInput & { code: string }) =>
    api.adminPatchCoupon(code, input),
  );

export const useDeleteCoupon = () =>
  useCouponMutation((code: string) => api.adminDeleteCoupon(code));

// ── instructor ────────────────────────────────────────────────────────────
export const useInstructorProfile = (enabled = true) =>
  useQuery({ queryKey: qk.instructorProfile, queryFn: api.instructorProfile, enabled });

export const useInstructorCourses = () =>
  useQuery({ queryKey: qk.instructorCourses, queryFn: api.instructorCourses });

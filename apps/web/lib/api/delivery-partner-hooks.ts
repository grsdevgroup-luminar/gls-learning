"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api, partnerApi } from "./endpoints";

export const useMyDeliveryPartner = () =>
  useQuery({ queryKey: ["me", "delivery-partner"], queryFn: () => api.myDeliveryPartner() });

export const useMyPartnerApplication = (enabled = true) =>
  useQuery({
    queryKey: ["me", "delivery-partner", "application"],
    queryFn: () => api.myDeliveryPartnerApplication(),
    enabled,
  });

/** One page of commission history. Keeps the previous page on screen while
 *  a filter or page change loads. */
export const useMyPartnerCommissions = (params: {
  page: number;
  pageSize: number;
  status?: string;
  campaignCode?: string;
  month?: string;
}) =>
  useQuery({
    queryKey: ["me", "delivery-partner", "commissions", params],
    queryFn: () => api.myPartnerCommissions(params),
    placeholderData: keepPreviousData,
  });

export const useMyPartnerMonthlyCommissions = () =>
  useQuery({
    queryKey: ["me", "delivery-partner", "commissions", "monthly"],
    queryFn: () => api.myPartnerMonthlyCommissions(),
  });

export const useMyPartnerCampaignPerformance = () =>
  useQuery({
    queryKey: ["me", "delivery-partner", "commissions", "campaigns"],
    queryFn: () => api.myPartnerCampaignPerformance(),
  });

export const useMyPartnerReferrals = () =>
  useQuery({
    queryKey: ["me", "delivery-partner", "referrals"],
    queryFn: () => api.myDeliveryPartnerReferrals(),
  });

export const useMyPartnerCampaigns = () =>
  useQuery({
    queryKey: ["me", "delivery-partner", "campaigns"],
    queryFn: () => api.myPartnerCampaigns(),
  });

export const useMyPartnerCourseAssignments = () =>
  useQuery({
    queryKey: ["me", "delivery-partner", "courses"],
    queryFn: partnerApi.courses,
  });

export const useMyPartnerMembers = () =>
  useQuery({
    queryKey: ["me", "delivery-partner", "members"],
    queryFn: () => api.myDeliveryPartnerMembers(),
  });

export const useMyPartnerInvitations = () =>
  useQuery({
    queryKey: ["me", "delivery-partner", "invitations"],
    queryFn: () => api.myDeliveryPartnerInvitations(),
  });

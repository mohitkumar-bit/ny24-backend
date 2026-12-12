import User from "../models/authModal.js";

export const hasActiveBusinessPlan = (user) => {
  const sub = user?.subscription;
  return sub?.plan === "business" && sub?.status === "active";
};

export const formatVerificationForClient = (user) => {
  const v = user.verification || {};
  const submittedAt = v.submittedAt ? new Date(v.submittedAt) : null;

  return {
    isVerified: !!user.isVerified,
    status: v.status || "none",
    submittedAt: v.submittedAt,
    reviewedAt: v.reviewedAt,
    rejectionReason: v.rejectionReason,
    canReviewAt: submittedAt,
    hoursUntilReview: 0,
    canSubmit: hasActiveBusinessPlan(user) && !user.isVerified && v.status !== "pending",
    eligible: hasActiveBusinessPlan(user),
  };
};

export const assertBusinessPlan = async (userId) => {
  const user = await User.findById(userId).populate("subscription");
  if (!user) throw new Error("USER_NOT_FOUND");
  if (!hasActiveBusinessPlan(user)) throw new Error("NOT_BUSINESS_PLAN");
  return user;
};

/** Admins can approve as soon as a verification is submitted. */
export const canAdminApprove = (submittedAt) => Boolean(submittedAt);

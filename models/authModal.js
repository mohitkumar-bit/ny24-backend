import mongoose from "mongoose";

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },

    email: {
      type: String,
      unique: true,
      sparse: true,
      lowercase: true,
      trim: true,
      index: true,
    },

    isWorker: {
      type: Boolean,
      default: false,
    },

    // Set to "en" when an account is created; older accounts stay unset until the app syncs its choice
    language: {
      type: String,
      enum: ["en", "hi"],
    },

    phone: {
      type: String,
      unique: true,
      sparse: true,
      match: [/^[0-9]{10}$/, "Invalid phone number"],
    },
    
    bio: {
      type: String,
      trim: true,
      maxlength: 29,
    },

    profilePicture: {
      type: String,
      default: null,
    },

    blockedUsers: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    ],

    isBlocked: {
      type: Boolean,
      default: false,
    },

    accountBlockReason: {
      type: String,
      default: null,
    },

    accountBlockedAt: {
      type: Date,
      default: null,
    },

    password: {
      type: String,
      required: false,
      minlength: 6,
      select: false,
    },

    location: {
      type: {
        type: String,
        enum: ["Point"],
        default: "Point",
      },
      coordinates: {
        type: [Number], // [lng, lat]
        default: [0, 0],
      },

      address: String,
      city: String,
      district: String,
      state: String,
      pincode: String,
    },

    savedJobs: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "JobPost",
      },
    ],

    subscription: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Subscription",
    },
    
    pinnedConversations: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Conversation",
      },
    ],

    chatSlots: [
      {
        conversationId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Conversation",
          required: true,
        },
        openedAt: {
          type: Date,
          required: true,
        },
        expiresAt: {
          type: Date,
          default: null,
        },
      },
    ],

    refreshToken: {
      type: String,
    },

    activeSessionId: {
      type: String,
      default: null,
    },

    lastLoginAt: {
      type: Date,
    },

    isVerified: {
      type: Boolean,
      default: false,
    },

    /** True after phone OTP is verified during registration; false until signup OTP completes. */
    verified: {
      type: Boolean,
      default: false,
    },

    /** DigiLocker / Aadhaar KYC snapshot (saved on verification submit). */
    aadhaar: {
      maskedNumber: String,
      name: String,
      dob: String,
      gender: String,
      careOf: String,
      photoLink: String,
      digilockerVerificationId: String,
      verifiedAt: Date,
      address: {
        house: String,
        street: String,
        vtc: String,
        dist: String,
        state: String,
        pincode: String,
        country: String,
        full: String,
      },
    },

    verification: {
      status: {
        type: String,
        enum: ["none", "pending", "approved", "rejected"],
        default: "none",
      },
      submittedAt: Date,
      reviewedAt: Date,
      selfieUrl: String,
      aadhaarUrl: String,
      panUrl: String,
      maskedAadhaar: String,
      aadhaarVerifiedAt: Date,
      /** Full DigiLocker Aadhaar payload shown to admin. */
      aadhaarDetails: {
        maskedNumber: String,
        name: String,
        dob: String,
        gender: String,
        careOf: String,
        photoLink: String,
        digilockerVerificationId: String,
        address: {
          house: String,
          street: String,
          vtc: String,
          dist: String,
          state: String,
          pincode: String,
          country: String,
          full: String,
        },
      },
      aadhaarOtpSession: {
        /** DigiLocker verification_id (legacy OTP used referenceId too). */
        referenceId: String,
        requestId: String,
        authorizeUrl: String,
        maskedAadhaar: String,
        sentAt: Date,
        expiresAt: Date,
      },
      rejectionReason: String,
    },

    pushTokens: [
      {
        token: { type: String, required: true },
        device: { type: String, default: "unknown" },
        updatedAt: { type: Date, default: Date.now },
      },
    ],

    quotaMonthKey: {
      type: String,
      default: null,
    },
    monthlyPostCount: {
      type: Number,
      default: 0,
    },
    monthlyFeaturedCount: {
      type: Number,
      default: 0,
    },
    extraPostCredits: {
      type: Number,
      default: 0,
    },
    extraFeatureCredits: {
      type: Number,
      default: 0,
    },
    videoPostCredits: {
      type: Number,
      default: 0,
    },
    bannerAdCredits: {
      type: Number,
      default: 0,
    },

    /** Lifetime bill generations used on free plan (paid plans ignore this). */
    billsGeneratedCount: {
      type: Number,
      default: 0,
    },
  },

  { timestamps: true }

);

const User = mongoose.model("User", userSchema);

export default User;

/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as _test from "../_test.js";
import type * as accountDeletion from "../accountDeletion.js";
import type * as albums from "../albums.js";
import type * as crons from "../crons.js";
import type * as expenseClaims from "../expenseClaims.js";
import type * as faces from "../faces.js";
import type * as features from "../features.js";
import type * as filmProjects from "../filmProjects.js";
import type * as films from "../films.js";
import type * as groups from "../groups.js";
import type * as http from "../http.js";
import type * as images from "../images.js";
import type * as inviteMail from "../inviteMail.js";
import type * as invites from "../invites.js";
import type * as lib_accountState from "../lib/accountState.js";
import type * as lib_auth from "../lib/auth.js";
import type * as lib_budget from "../lib/budget.js";
import type * as lib_claimShape from "../lib/claimShape.js";
import type * as lib_clusterSummaries from "../lib/clusterSummaries.js";
import type * as lib_constantTime from "../lib/constantTime.js";
import type * as lib_constants from "../lib/constants.js";
import type * as lib_email from "../lib/email.js";
import type * as lib_emailTemplates from "../lib/emailTemplates.js";
import type * as lib_exifOrientation from "../lib/exifOrientation.js";
import type * as lib_expoPush from "../lib/expoPush.js";
import type * as lib_faceCascade from "../lib/faceCascade.js";
import type * as lib_filmOriginals from "../lib/filmOriginals.js";
import type * as lib_filmsS3 from "../lib/filmsS3.js";
import type * as lib_formatSet from "../lib/formatSet.js";
import type * as lib_jpegMeta from "../lib/jpegMeta.js";
import type * as lib_mailCover from "../lib/mailCover.js";
import type * as lib_mailjet from "../lib/mailjet.js";
import type * as lib_mailjetSmtp from "../lib/mailjetSmtp.js";
import type * as lib_mp4 from "../lib/mp4.js";
import type * as lib_names from "../lib/names.js";
import type * as lib_photoAccess from "../lib/photoAccess.js";
import type * as lib_photoFormats from "../lib/photoFormats.js";
import type * as lib_placeName from "../lib/placeName.js";
import type * as lib_profilePhoto from "../lib/profilePhoto.js";
import type * as lib_pushRows from "../lib/pushRows.js";
import type * as lib_pushShape from "../lib/pushShape.js";
import type * as lib_r2 from "../lib/r2.js";
import type * as lib_s3Presign from "../lib/s3Presign.js";
import type * as lib_selfTestImages from "../lib/selfTestImages.js";
import type * as lib_settlementImage from "../lib/settlementImage.js";
import type * as lib_settlementShape from "../lib/settlementShape.js";
import type * as lib_shapes from "../lib/shapes.js";
import type * as lib_testGate from "../lib/testGate.js";
import type * as lib_unpublish from "../lib/unpublish.js";
import type * as lib_upload from "../lib/upload.js";
import type * as lib_webCors from "../lib/webCors.js";
import type * as migration from "../migration.js";
import type * as monitoring from "../monitoring.js";
import type * as photoFormats from "../photoFormats.js";
import type * as photoMetadata from "../photoMetadata.js";
import type * as photos from "../photos.js";
import type * as push from "../push.js";
import type * as pushPhoto from "../pushPhoto.js";
import type * as settlements from "../settlements.js";
import type * as smoke from "../smoke.js";
import type * as uploads from "../uploads.js";
import type * as users from "../users.js";
import type * as videos from "../videos.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  _test: typeof _test;
  accountDeletion: typeof accountDeletion;
  albums: typeof albums;
  crons: typeof crons;
  expenseClaims: typeof expenseClaims;
  faces: typeof faces;
  features: typeof features;
  filmProjects: typeof filmProjects;
  films: typeof films;
  groups: typeof groups;
  http: typeof http;
  images: typeof images;
  inviteMail: typeof inviteMail;
  invites: typeof invites;
  "lib/accountState": typeof lib_accountState;
  "lib/auth": typeof lib_auth;
  "lib/budget": typeof lib_budget;
  "lib/claimShape": typeof lib_claimShape;
  "lib/clusterSummaries": typeof lib_clusterSummaries;
  "lib/constantTime": typeof lib_constantTime;
  "lib/constants": typeof lib_constants;
  "lib/email": typeof lib_email;
  "lib/emailTemplates": typeof lib_emailTemplates;
  "lib/exifOrientation": typeof lib_exifOrientation;
  "lib/expoPush": typeof lib_expoPush;
  "lib/faceCascade": typeof lib_faceCascade;
  "lib/filmOriginals": typeof lib_filmOriginals;
  "lib/filmsS3": typeof lib_filmsS3;
  "lib/formatSet": typeof lib_formatSet;
  "lib/jpegMeta": typeof lib_jpegMeta;
  "lib/mailCover": typeof lib_mailCover;
  "lib/mailjet": typeof lib_mailjet;
  "lib/mailjetSmtp": typeof lib_mailjetSmtp;
  "lib/mp4": typeof lib_mp4;
  "lib/names": typeof lib_names;
  "lib/photoAccess": typeof lib_photoAccess;
  "lib/photoFormats": typeof lib_photoFormats;
  "lib/placeName": typeof lib_placeName;
  "lib/profilePhoto": typeof lib_profilePhoto;
  "lib/pushRows": typeof lib_pushRows;
  "lib/pushShape": typeof lib_pushShape;
  "lib/r2": typeof lib_r2;
  "lib/s3Presign": typeof lib_s3Presign;
  "lib/selfTestImages": typeof lib_selfTestImages;
  "lib/settlementImage": typeof lib_settlementImage;
  "lib/settlementShape": typeof lib_settlementShape;
  "lib/shapes": typeof lib_shapes;
  "lib/testGate": typeof lib_testGate;
  "lib/unpublish": typeof lib_unpublish;
  "lib/upload": typeof lib_upload;
  "lib/webCors": typeof lib_webCors;
  migration: typeof migration;
  monitoring: typeof monitoring;
  photoFormats: typeof photoFormats;
  photoMetadata: typeof photoMetadata;
  photos: typeof photos;
  push: typeof push;
  pushPhoto: typeof pushPhoto;
  settlements: typeof settlements;
  smoke: typeof smoke;
  uploads: typeof uploads;
  users: typeof users;
  videos: typeof videos;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};

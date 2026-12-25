/**
 * Die Abläufe der App über der Datenbank: Konten, Abrufe, Rechnungen, Ziele der Weitergabe, Zustellungen, Zugang.
 * REST (api.ts) und Tests rufen nur diese Funktionen. Sie stehen nach Bereich in service/ und bekommen den
 * gemeinsamen Zustand (service/context.ts) als ersten Parameter; hier werden sie daran gebunden.
 */

import {
  authenticate,
  createAccessToken,
  getAccessSettings,
  recordCall,
  revokeAccessToken,
  setAccessEnabled,
} from "./service/access.ts";
import {
  createAccount,
  deleteAccount,
  forgetSession,
  getAccount,
  importSession,
  listAccounts,
  startLogin,
  updateAccount,
} from "./service/accounts.ts";
import { type Ctx, createContext, type ServiceOptions } from "./service/context.ts";
import { listCredentialSources } from "./service/credential-sources.ts";
import { listDeliveries, processDueDeliveries, retryDelivery } from "./service/deliveries.ts";
import {
  closeAllPortals,
  closePortal,
  openPortal,
  readPortalNetwork,
  readPortalPage,
  readPortalResponse,
  testRecipe,
} from "./service/development.ts";
import { releaseAccount } from "./service/held-invoices.ts";
import { exportInvoices } from "./service/invoice-export.ts";
import { getInvoice, getInvoiceFile, listInvoices } from "./service/invoices.ts";
import {
  deleteMailSettings,
  getMailSettings,
  microsoftInfo,
  saveMailSettings,
  testMail,
} from "./service/mail.ts";
import { cancelMicrosoft, getMicrosoftStatus, startMicrosoft } from "./service/microsoft.ts";
import { overview } from "./service/overview.ts";
import {
  contractSource,
  deleteOwnRecipe,
  getRecipeSource,
  loadOwnRecipes,
  saveOwnRecipe,
} from "./service/own-recipes.ts";
import { listRecipes, recipeErrors } from "./service/recipes.ts";
import { failInterruptedRuns } from "./service/run-abort.ts";
import {
  answerPrompt,
  getRun,
  idle,
  listRuns,
  shutdownRuns,
  startAllRuns,
  startRun,
} from "./service/runs.ts";
import { getSchedule, runScheduleIfDue, saveSchedule } from "./service/schedule.ts";
import {
  deleteSmtpSettings,
  getSmtpSettings,
  saveSmtpSender,
  saveSmtpSettings,
  testSmtp,
} from "./service/smtp.ts";
import { getSubmission, startSubmission } from "./service/submission.ts";
import { checkForUpdateIfDue, getUpdateStatus, saveUpdateSettings } from "./service/update.ts";
import {
  countExisting,
  createWebhook,
  deleteWebhook,
  getWebhook,
  listTargetTemplates,
  listWebhooks,
  sendExisting,
  setWebhookAccount,
  updateWebhook,
} from "./service/webhooks.ts";
import { getWindowSettings, saveWindowSettings } from "./service/window.ts";

export { type Access, TOKEN_SCOPES, type TokenScope } from "./service/access.ts";
export { retryDelaysMs, ServiceError, type ServiceOptions } from "./service/context.ts";

export type Service = ReturnType<typeof createService>;

/** Bindet einen Ablauf an den gemeinsamen Zustand */
const binder =
  (c: Ctx) =>
  <A extends unknown[], R>(f: (c: Ctx, ...args: A) => R) =>
  (...args: A) =>
    f(c, ...args);

/** Die Abläufe rund um Abrufe */
function bindRuns(c: Ctx) {
  const bind = binder(c);
  return {
    startRun: bind(startRun),
    startAllRuns: bind(startAllRuns),
    answerPrompt: bind(answerPrompt),
    getRun: bind(getRun),
    listRuns: bind(listRuns),
    idle: bind(idle),
    shutdownRuns: bind(shutdownRuns),
    failInterruptedRuns: bind(failInterruptedRuns),
  };
}

export function createService(options: ServiceOptions) {
  const c = createContext(options);
  const bind = binder(c);
  return {
    listRecipes: bind(listRecipes),
    recipeErrors: bind(recipeErrors),
    loadOwnRecipes: bind(loadOwnRecipes),
    contractSource,
    getRecipeSource: bind(getRecipeSource),
    saveOwnRecipe: bind(saveOwnRecipe),
    deleteOwnRecipe: bind(deleteOwnRecipe),
    openPortal: bind(openPortal),
    readPortalPage: bind(readPortalPage),
    readPortalNetwork: bind(readPortalNetwork),
    readPortalResponse: bind(readPortalResponse),
    closePortal: bind(closePortal),
    closeAllPortals: bind(closeAllPortals),
    testRecipe: bind(testRecipe),
    getSubmission: bind(getSubmission),
    startSubmission: bind(startSubmission),
    listAccounts: bind(listAccounts),
    listCredentialSources: bind(listCredentialSources),
    getAccount: bind(getAccount),
    createAccount: bind(createAccount),
    updateAccount: bind(updateAccount),
    deleteAccount: bind(deleteAccount),
    forgetSession: bind(forgetSession),
    importSession: bind(importSession),
    getMailSettings: bind(getMailSettings),
    saveMailSettings: bind(saveMailSettings),
    deleteMailSettings: bind(deleteMailSettings),
    testMail: bind(testMail),
    microsoftInfo,
    startMicrosoft: bind(startMicrosoft),
    getMicrosoftStatus: bind(getMicrosoftStatus),
    cancelMicrosoft: bind(cancelMicrosoft),
    getSmtpSettings: bind(getSmtpSettings),
    saveSmtpSettings: bind(saveSmtpSettings),
    saveSmtpSender: bind(saveSmtpSender),
    deleteSmtpSettings: bind(deleteSmtpSettings),
    testSmtp: bind(testSmtp),
    startLogin: bind(startLogin),
    releaseAccount: bind(releaseAccount),
    ...bindRuns(c),
    overview: bind(overview),
    listInvoices: bind(listInvoices),
    getInvoice: bind(getInvoice),
    getInvoiceFile: bind(getInvoiceFile),
    exportInvoices: bind(exportInvoices),
    listWebhooks: bind(listWebhooks),
    listTargetTemplates: bind(listTargetTemplates),
    getWebhook: bind(getWebhook),
    createWebhook: bind(createWebhook),
    updateWebhook: bind(updateWebhook),
    setWebhookAccount: bind(setWebhookAccount),
    deleteWebhook: bind(deleteWebhook),
    countExisting: bind(countExisting),
    sendExisting: bind(sendExisting),
    listDeliveries: bind(listDeliveries),
    retryDelivery: bind(retryDelivery),
    processDueDeliveries: bind(processDueDeliveries),
    getAccessSettings: bind(getAccessSettings),
    setAccessEnabled: bind(setAccessEnabled),
    createAccessToken: bind(createAccessToken),
    revokeAccessToken: bind(revokeAccessToken),
    authenticate: bind(authenticate),
    recordCall: bind(recordCall),
    getSchedule: bind(getSchedule),
    saveSchedule: bind(saveSchedule),
    runScheduleIfDue: bind(runScheduleIfDue),
    getWindowSettings: bind(getWindowSettings),
    saveWindowSettings: bind(saveWindowSettings),
    getUpdateStatus: bind(getUpdateStatus),
    saveUpdateSettings: bind(saveUpdateSettings),
    checkForUpdateIfDue: bind(checkForUpdateIfDue),
  };
}

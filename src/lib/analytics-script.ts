/**
 * /analytics.js: every tracking snippet in one file (PostHog, Google Tag
 * Manager). Each page loads it with one <script async> tag (Analytics.astro),
 * so changing tracking re-uploads this file instead of all ~76k pages.
 * Served with max-age=0 + must-revalidate (deploy_s3.py), so browsers pick up
 * a new version on their next visit.
 */
const GTM_ID = "GTM-TH2CKKXD";

export function analyticsScript(apiKey: string | undefined, apiHost: string): string {
  const parts: string[] = [];
  if (apiKey) {
    parts.push(
      "(function(apiKey, apiHost){",
      STUB,
      INIT,
      "})(" + JSON.stringify(apiKey) + ", " + JSON.stringify(apiHost) + ");",
    );
  }
  parts.push(
    "(function(){",
    "window.dataLayer = window.dataLayer || [];",
    "function gtag(){dataLayer.push(arguments);}",
    "window.gtag = window.gtag || gtag;",
    "gtag('js', new Date());",
    "var s = document.createElement('script'); s.async = true;",
    "s.src = 'https://www.googletagmanager.com/gtm.js?id=" + GTM_ID + "';",
    "document.head.appendChild(s);",
    "})();",
  );
  return parts.join("\n") + "\n";
}

const STUB = "!function(t,e){var o,n,p,r;e.__SV||(window.posthog && window.posthog.__loaded)||(window.posthog=e,e._i=[],e.init=function(i,s,a){function g(t,e){var o=e.split(\".\");2==o.length&&(t=t[o[0]],e=o[1]),t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}}p||((p=t.createElement(\"script\")).type=\"text/javascript\",p.crossOrigin=\"anonymous\",p.async=!0,p.src=s.api_host.replace(\".i.posthog.com\",\"-assets.i.posthog.com\")+\"/static/array.js\",p.onerror=function(){p=null},(r=t.getElementsByTagName(\"script\")[0]).parentNode.insertBefore(p,r));var u=e;for(void 0!==a?u=e[a]=[]:a=\"posthog\",u.people=u.people||[],Object.defineProperty(u,\"toString\",{configurable:!0,enumerable:!0,writable:!0,value:function(t){var e=\"posthog\";return\"posthog\"!==a&&(e+=\".\"+a),t||(e+=\" (stub)\"),e}}),Object.defineProperty(u.people,\"toString\",{configurable:!0,enumerable:!0,writable:!0,value:function(){return u.toString(1)+\".people (stub)\"}}),o=\"Gh Qh Zh Kh ed rd init Dd Ld Ed Rd Bd Nc Fd zd Td Jd Qd Zd Kd Yd Xd capture eu getExtension Nd $r Pd Od calculateEventProperties nv sv register register_once register_for_session unregister unregister_for_session lv Id ov getFeatureFlag getFeatureFlagPayload getFeatureFlagResult getAllFeatureFlags isFeatureEnabled reloadFeatureFlags updateFlags updateEarlyAccessFeatureEnrollment getEarlyAccessFeatures on onFeatureFlags onSurveysLoaded onSessionId getSurveys getActiveMatchingSurveys onActiveMatchingSurveysChanged renderSurvey displaySurvey cancelPendingSurvey canRenderSurvey canRenderSurveyAsync av identify setPersonProperties unsetPersonProperties group resetGroups setPersonPropertiesForFlags resetPersonPropertiesForFlags setGroupPropertiesForFlags resetGroupPropertiesForFlags reset uv shutdown setIdentity clearIdentity get_distinct_id getGroups get_session_id get_session_replay_url alias set_config startSessionRecording stopSessionRecording sessionRecordingStarted captureException addExceptionStep captureLog startExceptionAutocapture stopExceptionAutocapture loadToolbar get_property getSessionProperty ev Wd createPersonProfile setInternalOrTestUser iv ud ld opt_in_capturing opt_out_capturing ad has_opted_in_capturing has_opted_out_capturing get_explicit_consent_status is_capturing clear_opt_in_out_capturing Hd debug jc Ls getPageViewId captureTraceFeedback captureTraceMetric xd\".split(\" \"),n=0;n<o.length;n++)g(u,o[n]);e._i.push([i,s,a])},e.__SV=1)}(document,window.posthog||[]);";

const INIT = "posthog.init(apiKey, {\n      // Events go through our own reverse proxy (t.madewithwhat.net), which ad\n      // blockers do not list; ui_host keeps PostHog's own links working.\n      api_host: apiHost,\n      ui_host: \"https://us.posthog.com\",\n      defaults: \"2026-08-30\",\n      // Anonymous visitors don't create person profiles; identified users do.\n      person_profiles: \"identified_only\",\n      capture_pageview: true,\n      capture_pageleave: true,\n      persistence: \"localStorage+cookie\",\n      // No PostHog surveys run on the site; this skips loading surveys.js (~50 KB).\n      disable_surveys: true,\n    });";

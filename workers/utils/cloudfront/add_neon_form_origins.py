#!/usr/bin/env python3
"""Route the site's form POSTs to the Neon Functions through CloudFront.

    workers/.venv/bin/python workers/utils/cloudfront/add_neon_form_origins.py --dry-run
    workers/.venv/bin/python workers/utils/cloudfront/add_neon_form_origins.py --apply
    ... --remove --apply      # back to the HTTP API Lambda for both paths

Adds one origin per Neon Function (functions/submissions.ts, functions/newsletter.ts)
and two cache behaviors ahead of the /api/* catch-all (add_api_origins.py):

    /api/submit      -> the "submissions" Function
    /api/newsletter  -> the "newsletter" Function

A Function's URL is public, so each origin sends FORMS_ORIGIN_SECRET (from .env)
as X-Secret, and the Functions reject any request without it. CachingDisabled
and AllViewerExceptHostHeader, like the other /api routes: nothing is cached,
the visitor's IP (X-Forwarded-For) and body reach the Function, and the Host
header is the Function's own, which Neon routes on.

Function hosts come from `neon functions get <slug>` (or --submissions-host /
--newsletter-host). Idempotent: re-running with the same config changes nothing.
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlparse

import boto3
from botocore.exceptions import BotoCoreError, ClientError
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[3]
load_dotenv(ROOT / ".env")

SECRET_HEADER = "X-Secret"
# CloudFront managed policies (same IDs in every account/region).
CACHING_DISABLED_POLICY_ID = "4135ea2d-6df8-44a3-9df3-4b5a84be39ad"
ALL_VIEWER_EXCEPT_HOST_HEADER_POLICY_ID = "b689b0a8-53d0-40ab-baf2-68738e2966ac"

# path pattern -> (origin id, Neon Function slug)
ROUTES = {
    "/api/submit": ("madewith-neon-submissions", "submissions"),
    "/api/newsletter": ("madewith-neon-newsletter", "newsletter"),
}


def function_host(slug: str) -> str:
    out = subprocess.run(["neon", "functions", "get", slug, "-o", "json"], cwd=ROOT, capture_output=True, text=True)
    if out.returncode != 0:
        sys.exit(f"ERROR: neon functions get {slug} failed: {out.stderr.strip()}")
    return urlparse(json.loads(out.stdout)["invocation_url"]).netloc


def origin(origin_id: str, host: str, secret: str) -> dict:
    return {
        "Id": origin_id,
        "DomainName": host,
        "OriginPath": "",
        "CustomHeaders": {"Quantity": 1, "Items": [{"HeaderName": SECRET_HEADER, "HeaderValue": secret}]},
        "CustomOriginConfig": {
            "HTTPPort": 80,
            "HTTPSPort": 443,
            "OriginProtocolPolicy": "https-only",
            "OriginSslProtocols": {"Quantity": 1, "Items": ["TLSv1.2"]},
            "OriginReadTimeout": 30,
            "OriginKeepaliveTimeout": 5,
        },
        "ConnectionAttempts": 3,
        "ConnectionTimeout": 10,
    }


def behavior(path_pattern: str, origin_id: str) -> dict:
    return {
        "PathPattern": path_pattern,
        "TargetOriginId": origin_id,
        "TrustedSigners": {"Enabled": False, "Quantity": 0},
        "TrustedKeyGroups": {"Enabled": False, "Quantity": 0},
        "ViewerProtocolPolicy": "https-only",
        "AllowedMethods": {
            "Quantity": 7,
            "Items": ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"],
            "CachedMethods": {"Quantity": 2, "Items": ["GET", "HEAD"]},
        },
        "SmoothStreaming": False,
        "Compress": True,
        "LambdaFunctionAssociations": {"Quantity": 0},
        "FunctionAssociations": {"Quantity": 0},
        "FieldLevelEncryptionId": "",
        "CachePolicyId": CACHING_DISABLED_POLICY_ID,
        "OriginRequestPolicyId": ALL_VIEWER_EXCEPT_HOST_HEADER_POLICY_ID,
        "GrpcConfig": {"Enabled": False},
    }


def describe(config: dict) -> None:
    for o in config["Origins"]["Items"]:
        print(f"    origin   {o['Id']:<28} -> {o['DomainName']}")
    for b in [config["DefaultCacheBehavior"]] + config.get("CacheBehaviors", {}).get("Items", []):
        print(f"    behavior {b.get('PathPattern', '(default)'):<28} -> {b['TargetOriginId']}")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--distribution-id", default=os.getenv("AWS_CLOUDFRONT_DISTRIBUTION_ID"))
    ap.add_argument("--submissions-host")
    ap.add_argument("--newsletter-host")
    ap.add_argument("--remove", action="store_true", help="take the two routes and origins out again")
    mode = ap.add_mutually_exclusive_group(required=True)
    mode.add_argument("--dry-run", action="store_true")
    mode.add_argument("--apply", action="store_true")
    args = ap.parse_args()

    if not args.distribution_id:
        sys.exit("ERROR: set AWS_CLOUDFRONT_DISTRIBUTION_ID or pass --distribution-id")
    secret = os.getenv("FORMS_ORIGIN_SECRET")
    if not secret and not args.remove:
        sys.exit("ERROR: FORMS_ORIGIN_SECRET is missing from .env (the Functions' origin secret)")

    cf = boto3.client("cloudfront")
    got = cf.get_distribution_config(Id=args.distribution_id)
    config, etag = got["DistributionConfig"], got["ETag"]
    print(f"distribution {args.distribution_id}\n  before:")
    describe(config)

    ours_ids = {oid for oid, _ in ROUTES.values()}
    origins = [o for o in config["Origins"]["Items"] if o["Id"] not in ours_ids]
    behaviors = [b for b in config.get("CacheBehaviors", {}).get("Items", []) if b.get("PathPattern") not in ROUTES]
    if not args.remove:
        hosts = {"submissions": args.submissions_host, "newsletter": args.newsletter_host}
        for path, (oid, slug) in ROUTES.items():
            host = hosts[slug] or function_host(slug)
            print(f"  {path:<16} -> {host}")
            origins.append(origin(oid, host, secret))
        # Exact paths first: CloudFront takes the first behavior that matches, and /api/* would match too.
        behaviors = [behavior(path, oid) for path, (oid, _) in ROUTES.items()] + behaviors
    config["Origins"] = {"Quantity": len(origins), "Items": origins}
    config["CacheBehaviors"] = {"Quantity": len(behaviors), "Items": behaviors}

    print("\n  after:")
    describe(config)
    if args.dry_run:
        print("\ndry run — nothing changed")
        return 0
    try:
        result = cf.update_distribution(Id=args.distribution_id, IfMatch=etag, DistributionConfig=config)
    except (BotoCoreError, ClientError) as exc:
        print(f"ERROR: update failed: {exc}", file=sys.stderr)
        return 1
    print(f"\napplied — status {result['Distribution']['Status']} (propagation takes a few minutes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

# The public demo: the page of this repository as static files, with no
# server behind it. A private bucket and CloudFront serve web/ as it is;
# demo/web/ stands in for Cognito and the API in the browser of the visitor
# (kit.js, api.js), over the examples of seed/seed.json. The module of the
# repository is not deployed here. The CI deploys it from this directory.
provider "aws" {
  region = var.region

  default_tags {
    tags = var.tags
  }
}

provider "aws" {
  alias  = "global"
  region = "us-east-1"

  default_tags {
    tags = var.tags
  }
}

data "aws_caller_identity" "current" {}

locals {
  web_bucket = "${var.name}-web-${data.aws_caller_identity.current.account_id}"

  # The version of the page: the newest entry of CHANGELOG.md.
  version = regex("(?m)^## (v[0-9]+\\.[0-9]+\\.[0-9]+)(?:\\s|$)", file("${path.module}/../CHANGELOG.md"))[0]

  # Published on the sign-in page, which shows after a sign-out.
  email    = "demo@example.com"
  password = "Demo-Password-1"

  # The page without the library of Cognito, and with the
  # scripts of the demo before app.js.
  index = replace(
    replace(file("${path.module}/../web/index.html"), "/ *<script src=\"https://cdn\\.jsdelivr\\.net/npm/amazon-cognito[^>]*></script>\\n/", ""),
    "<script src=\"/app.js\"></script>",
    "<script src=\"/demo/kit.js\"></script>\n  <script src=\"/demo/carexpenses.js\"></script>\n  <script src=\"/demo/api.js\"></script>\n  <script src=\"/app.js\"></script>",
  )
  index_html = replace(local.index, "</head>", "  <link rel=\"stylesheet\" href=\"/demo/kit.css\">\n</head>")

  # What Settings → Backups says a backup holds.
  backups = { table = true, users = true, files = ["files"], ssm = "/${var.name}/" }

  config_js = join("\n", [
    templatefile("${path.module}/../web/config.js.tftpl", {
      region          = var.region
      user_pool_id    = "static-demo"
      client_id       = "static-demo"
      backup          = jsonencode(false)
      backup_contents = jsonencode(local.backups)
      issuer          = jsonencode("Cars demo")
      demo            = jsonencode({ email = local.email, password = local.password, static = true })
    }),
    "window.STATIC_DEMO = ${jsonencode({
      name       = var.name
      version    = local.version
      repository = "Tozapid/terraform-aws-cars-serverless"
      email      = local.email
      password   = local.password
      backups    = local.backups
      seed       = jsondecode(file("${path.module}/../seed/seed.json"))
    })};",
    "",
  ])

  # The examples have no files of their own.
  example_files = {}

  # The short forms /add/<kind>/<car>/ are the page under another address.
  viewer_request = [aws_cloudfront_function.manifest.arn]

  csp = join("; ", [
    "default-src 'self'",
    # The QR code of two-factor authentication, and the map.
    "script-src 'self' https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/ https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/ https://cdnjs.cloudflare.com/ajax/libs/leaflet.markercluster/1.5.3/",
    "style-src 'self' https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/ https://cdnjs.cloudflare.com/ajax/libs/leaflet.markercluster/1.5.3/",
    # Files of a visitor are blob: URLs; the map tiles are OpenStreetMap's.
    "img-src 'self' blob: data: https://tile.openstreetmap.org",
    # The service worker (web/sw.js) fetches and keeps the libraries itself.
    "connect-src 'self' https://cdn.jsdelivr.net/npm/amazon-cognito-identity-js@6.3.15/ https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/ https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/ https://cdnjs.cloudflare.com/ajax/libs/leaflet.markercluster/1.5.3/",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ])
}

# The manifest and the address of a short form, as in the module.
resource "aws_cloudfront_function" "manifest" {
  provider = aws.global
  name     = "${var.name}-manifest"
  runtime  = "cloudfront-js-2.0"
  publish  = true
  comment  = "The manifest of a short form, so that the home screen opens the form."
  code     = file("${path.module}/../cloudfront/manifest.js")
}

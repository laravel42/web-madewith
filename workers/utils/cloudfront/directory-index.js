// Viewer-request rewrite for a static site on an S3 REST origin.
//
// S3's REST API has no directory-index behaviour, so /blog/ asks for the key
// "blog/" which does not exist and returns 403. Astro emits every page as
// <path>/index.html, so map the visitor URL onto that key.
//
// Written in ES5 (no endsWith/includes) so it runs on either CloudFront
// Functions runtime.
function handler(event) {
    var request = event.request;
    var uri = request.uri;

    if (uri.charAt(uri.length - 1) === '/') {
        request.uri = uri + 'index.html';
    } else if (uri.lastIndexOf('.') <= uri.lastIndexOf('/')) {
        // No extension in the final segment: /about -> 301 /about/. Serving
        // both forms with a 200 gave every page two URLs; the canonical (and
        // every internal link) uses the trailing slash. Comparing the last dot
        // to the last slash keeps /a.b/c working.
        return {
            statusCode: 301,
            statusDescription: 'Moved Permanently',
            headers: {
                location: { value: uri + '/' + queryString(request.querystring) },
                'cache-control': { value: 'public, max-age=86400' }
            }
        };
    }
    return request;
}

// Rebuild "?a=1&b=2" from CloudFront's querystring object, keeping repeats.
function queryString(qs) {
    var parts = [];
    for (var key in qs) {
        var entry = qs[key];
        var values = entry.multiValue ? entry.multiValue : [entry];
        for (var i = 0; i < values.length; i++) {
            var v = values[i].value;
            parts.push(v === '' ? key : key + '=' + v);
        }
    }
    return parts.length ? '?' + parts.join('&') : '';
}

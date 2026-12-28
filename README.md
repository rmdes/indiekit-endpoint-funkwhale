# @rmdes/indiekit-endpoint-funkwhale

[Funkwhale](https://www.funkwhale.audio) listening activity endpoint for Indiekit. Collect what you listen to, your favorite tracks and statistics, and publish them as data.

The plug-in collects and publishes. It does not add a page to your website: your theme does that, whatever it is built with. See [Show it on your website](#show-it-on-your-website).

The data is public: anyone who knows the address can read it.

## Installation

```bash
npm install @rmdes/indiekit-endpoint-funkwhale
```

## Configuration

Add to your `indiekit.config.js`:

```javascript
export default {
  plugins: ["@rmdes/indiekit-endpoint-funkwhale"],
  "@rmdes/indiekit-endpoint-funkwhale": {
    instanceUrl: "https://funkwhale.example",
    username: "your-username",
  },
};
```

| Option | Type | Description |
| :--- | :--- | :--- |
| `instanceUrl` | `string` | Address of your Funkwhale server. **Required**, defaults to the `FUNKWHALE_INSTANCE` environment variable. |
| `token` | `string` | Access token. **Required**, defaults to the `FUNKWHALE_TOKEN` environment variable. Keep it there, not in the configuration file. |
| `username` | `string` | Your username on that server. **Required**, defaults to the `FUNKWHALE_USERNAME` environment variable. Without it, favorites are those of everyone on the server. |
| `mountPath` | `string` | Path to the plug-in. _Optional_, defaults to `/funkwhale`. |
| `limits` | `object` | How many items to return: `listenings` (20), `favorites` (20), `topArtists` (10) and `topAlbums` (10). _Optional_. |
| `syncInterval` | `number` | How often to save new listenings, in milliseconds. _Optional_, defaults to `300000` (5 minutes). |
| `cacheTtl` | `number` | How long to keep Funkwhale's list of favorites, in milliseconds. _Optional_, defaults to `900000` (15 minutes). Listenings are kept for a minute at most. |

To get a token, sign in to Funkwhale, go to **Settings**, then **Applications**, and create an application with read permissions.

## Requirements

- **Indiekit:** `>=1.0.0-beta.25`
- **Database:** for statistics, any [database adapter](https://getindiekit.com/api/add-collection) Indiekit offers
- **Node.js:** `>=22.1`
- **Funkwhale:** a server with version 2 of the API

## Data

| Address | Contents |
| :--- | :--- |
| `/funkwhale/api/listenings?page=1&limit=20` | `listenings`: what you listened to, latest first |
| `/funkwhale/api/now-playing` | The latest listening. `status` is `now-playing` for an hour, then `recently-played` for a day |
| `/funkwhale/api/favorites?page=1&limit=20` | `favorites`: your favorite tracks |
| `/funkwhale/api/stats` | `summary`, `topArtists` and `topAlbums`, each for `all`, `month` and `week`, and `trends`: plays per day over 30 days |
| `/funkwhale/api/stats/trends?days=30` | `trends`: plays per day, for up to 90 days |

When Funkwhale refuses a request, or there is no database to count from, the answer is an error status, so that a site build stops instead of publishing an empty page.

## Show it on your website

Read the data when your site builds, and rebuild it on a schedule: listening to a track does not trigger a build the way publishing a post does. Replace `https://indiekit.example` with the address of your Indiekit server.

The examples put the page at `/listening/`. If Indiekit and your website share one domain, `/funkwhale` belongs to the plug-in. They show your latest listenings; the other data works the same way.

### Eleventy

`_data/listening.js`:

```js
export default async function () {
  const response = await fetch("https://indiekit.example/funkwhale/api/listenings");
  if (!response.ok) throw new Error(`Funkwhale: ${response.status}`);
  return response.json();
}
```

`listening.njk`, in your content directory:

```njk
---
title: Listening
permalink: /listening/
---
<ul>
{% for item in listening.listenings %}
  <li>
    <a href="{{ item.trackUrl }}">{{ item.track }}</a>
    {{ item.artist }}
  </li>
{% endfor %}
</ul>
```

### Hugo

`content/listening.md`:

```md
---
title: Listening
layout: listening
---
```

`layouts/_default/listening.html`:

```go-html-template
{{ define "main" }}
{{ $url := "https://indiekit.example/funkwhale/api/listenings" }}
{{ with try (resources.GetRemote $url) }}
  {{ with .Err }}
    {{ errorf "Funkwhale: %s" . }}
  {{ else with .Value }}
    {{ $data := . | transform.Unmarshal (dict "format" "json") }}
    <ul>
    {{ range $data.listenings }}
      <li>
        <a href="{{ .trackUrl }}">{{ .track }}</a>
        {{ .artist }}
      </li>
    {{ end }}
    </ul>
  {{ else }}
    {{ errorf "Funkwhale: nothing at %s" $url }}
  {{ end }}
{{ end }}
{{ end }}
```

Hugo keeps what it downloads: build with `--ignoreCache`, or set `maxAge` for `getresource` under [caches](https://gohugo.io/configuration/caches/).

Hugo does not read from `localhost` or a private address by default. To try this with Indiekit on your own machine, allow its address:

```sh
HUGO_SECURITY_HTTP_URLS='^http://localhost:3000/' hugo --ignoreCache
```

### Jekyll

Jekyll cannot read an address itself. Download the file before each build:

```sh
curl -fsS https://indiekit.example/funkwhale/api/listenings -o _data/listening.json
```

`listening.html`:

```liquid
---
title: Listening
permalink: /listening/
---
<ul>
{% for item in site.data.listening.listenings %}
  <li>
    <a href="{{ item.trackUrl }}">{{ item.track | escape }}</a>
    {{ item.artist | escape }}
  </li>
{% endfor %}
</ul>
```

## License

MIT

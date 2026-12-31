# Security and privacy review (experimental source beta)

Do not run old automatic installer to compare results. Review source and fixtures only.

The default CLI invokes no shell, subprocess, network request or file write. A file read is limited to 1 MiB and regular-file checks; only recognized configuration facts are reported. Do not use untrusted paths or directories: lexical/metadata checks are not a complete defense against filesystem races, Windows reparse points or remotely mounted filesystems. A nominated Doctor report is treated as unverified data and parsed under the same bounds. GPU status import does not establish present hardware. Unknown schemas fail closed. The sole optional HTTP adapter uses fixed IPv4 loopback GET requests, no redirects, 2-second deadline per request, 256 KiB body cap and a bounded model list; actual host inference and tool use are never requested. WSL loopback is withheld. Even a loopback listener can be a proxy.

Reports may reveal memory/storage capacity and check status; review before sharing. No credentials, raw configuration, paths, user-supplied model IDs or Doctor messages are included in normal output. Do not enter credentials in CLI arguments. Do not paste secrets into public issues.

For sensitive concerns, use GitHub private vulnerability reporting if enabled, or a verified private route to MetadataKing. If neither is available, request a private contact method without describing the vulnerability. Do not post sensitive details, real configuration or private logs publicly. Linux fixture-tested only; native Windows/WSL2 and live service compatibility remain unverified.

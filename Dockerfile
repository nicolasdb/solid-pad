# solid-pad: stock Etherpad + our plugins + the skin. Etherpad is never patched.
# Pinned to the tag that was current on 2026-12-04; a bump is a decision (see CLAUDE.md).
# NOTE: Etherpad 3.x needs Node >= 24, which this base image has (docs/spike.md).
FROM etherpad/etherpad:3.3.22

USER root
COPY plugins /opt/solid-pad/plugins
COPY start /opt/solid-pad/start
COPY skin/solid-pad /opt/solid-pad/skin/solid-pad
RUN chown -R etherpad:0 /opt/solid-pad

USER etherpad
WORKDIR /opt/etherpad-lite
# Plugins are installed by path: pnpm links them into src/plugin_packages.
# (`--path` takes one plugin per call: found in the spike.)
RUN pnpm run plugins i --path /opt/solid-pad/plugins/ep_solid_oidc \
 && pnpm run plugins i --path /opt/solid-pad/plugins/ep_solid_collective \
 && pnpm run plugins i --path /opt/solid-pad/plugins/ep_solid_snapshot \
 && pnpm run plugins i ep_markdown@12.0.44 \
 && pnpm run plugins i ep_headings2@0.2.145 \
 && pnpm run plugins i ep_author_neat2@2.0.66 \
 && cp var/installed_plugins.json /opt/solid-pad/installed_plugins.json \
 && cp -r /opt/solid-pad/skin/solid-pad src/static/skins/solid-pad

ENV NODE_ENV=production
EXPOSE 9001
ENTRYPOINT ["/opt/solid-pad/start/entrypoint.sh"]
CMD []

#version 330

in vec2 fragTexCoord;
in vec4 fragColor;
in vec3 fragNormal;
in vec3 fragWorldPos;

uniform sampler2D texture0;
uniform vec4 colDiffuse;

uniform vec3 viewPos;
uniform vec3 sunDir;
uniform vec3 sunColor;
uniform vec3 skyColor;
uniform vec3 groundColor;
uniform vec3 fogColor;
uniform float fogStart;
uniform float fogEnd;
uniform float rimStrength;
uniform float specStrength;

out vec4 finalColor;

void main()
{
    vec4 texel = texture(texture0, fragTexCoord);
    vec4 base = texel * colDiffuse * fragColor;
    if (base.a < 0.05) discard;

    vec3 N = normalize(fragNormal);
    vec3 L = normalize(sunDir);
    vec3 V = normalize(viewPos - fragWorldPos);

    /* Half-Lambert wrap diffuse for soft matte-clay / miniature toy feel */
    float ndotl = dot(N, L);
    float wrapDiff = clamp(ndotl * 0.55 + 0.50, 0.0, 1.0);
    wrapDiff = mix(wrapDiff, smoothstep(0.15, 0.85, wrapDiff), 0.35);

    /* Hemisphere ambient: cool sky above, warm terracotta ground bounce below */
    float hemi = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 ambient = mix(groundColor, skyColor, hemi) * 0.58;

    /* Soft satin specular (Blinn-Phong) */
    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0), 22.0) * specStrength;

    /* Toy-vinyl silhouette rim highlight */
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.8);
    vec3 rim = skyColor * fresnel * rimStrength;

    vec3 lit = base.rgb * (ambient + sunColor * wrapDiff * 0.78) + sunColor * spec + rim;

    /* Gentle depth fog for distant mountains/islands (playable plane Z=0 stays crystal clear) */
    float depth = max(0.0, -fragWorldPos.z);
    float fogFactor = clamp((depth - fogStart) / max(0.001, fogEnd - fogStart), 0.0, 0.72);
    lit = mix(lit, fogColor, fogFactor);

    finalColor = vec4(lit, base.a);
}

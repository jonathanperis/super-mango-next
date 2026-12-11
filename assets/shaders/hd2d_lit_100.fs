#version 100
precision mediump float;

varying vec2 fragTexCoord;
varying vec4 fragColor;
varying vec3 fragNormal;
varying vec3 fragWorldPos;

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

void main()
{
    vec4 texel = texture2D(texture0, fragTexCoord);
    vec4 base = texel * colDiffuse * fragColor;
    if (base.a < 0.05) discard;

    vec3 N = normalize(fragNormal);
    vec3 L = normalize(sunDir);
    vec3 V = normalize(viewPos - fragWorldPos);

    float ndotl = dot(N, L);
    float wrapDiff = clamp(ndotl * 0.55 + 0.50, 0.0, 1.0);

    float hemi = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 ambient = mix(groundColor, skyColor, hemi) * 0.58;

    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0), 22.0) * specStrength;

    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.8);
    vec3 rim = skyColor * fresnel * rimStrength;

    vec3 lit = base.rgb * (ambient + sunColor * wrapDiff * 0.78) + sunColor * spec + rim;

    float depth = max(0.0, -fragWorldPos.z);
    float fogFactor = clamp((depth - fogStart) / max(0.001, fogEnd - fogStart), 0.0, 0.72);
    lit = mix(lit, fogColor, fogFactor);

    gl_FragColor = vec4(lit, base.a);
}

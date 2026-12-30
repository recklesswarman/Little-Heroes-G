// The 3D model an item really has. Older shop items carried a stand-in model (the same
// astronaut for every item), and copies saved on devices or in the household may still
// have it, so it is ignored everywhere: those items show their own picture instead.
const STAND_IN_MODELS = [/modelviewer\.dev\/shared-assets\/models\/Astronaut\.glb/i];

export function isStandInModel(url) {
  return STAND_IN_MODELS.some((re) => re.test(String(url || '')));
}

export function realModelUrl(item) {
  // An item with its own picture shows that: a copy saved earlier may still name a model that looks different.
  if (item?.id && String(item.image || '').endsWith(`/assets/rewards/${item.id}.webp`)) return '';
  const url = item?.modelUrl || '';
  return url && !isStandInModel(url) ? url : '';
}

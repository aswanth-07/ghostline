// Policy worker: owns the network and its recurrent memory so inference never
// blocks rendering.

import { PolicyNetwork } from '../core/policy.js';

let network = null;

self.onmessage = (event) => {
  const message = event.data;
  if (message.type === 'init') {
    network = new PolicyNetwork(message.buffer, message.manifest);
    self.postMessage({ type: 'ready', parameters: network.parameters });
  } else if (message.type === 'reset') {
    if (network) network.reset();
  } else if (message.type === 'step' && network) {
    const started = performance.now();
    const action = network.step(message.obs);
    self.postMessage({
      type: 'action',
      id: message.id,
      action,
      value: network.value,
      probabilities: network.probabilities.slice(),
      hidden: network.hidden.slice(),
      ms: performance.now() - started,
    });
  }
};

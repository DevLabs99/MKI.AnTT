// Finalized public reads and at most one unsigned simulation. Never requests a signature.
import { readFileSync } from 'node:fs'
import { deploymentReview, simulateStep, totalSteps } from '../src/launch/deploy.ts'
import { upgradeReview, simulateUpgrade } from '../src/launch/upgrade.ts'
import { payer } from '../src/launch/mainnet.ts'
import { checkProtection } from '../src/launch/operator.ts'
import { mainnet } from '../src/launch/client.ts'
import { sol } from '../src/launch/policy.ts'
const bytes = readFileSync('public/builds/launch-guard.so')
const review = await deploymentReview(bytes)
await checkProtection()
if (review.complete) {
  const ready = await mainnet.readiness()
  console.log('Finalized launch guard verified at', ready.deployedSlot, ready.binary)
  const upgrade = await upgradeReview(readFileSync('public/builds/launch-guard-v2.so'))
  if (!upgrade.complete && !upgrade.executing) {
    const { compute } = await simulateUpgrade(upgrade, payer)
    console.log('Unsigned upgrade simulation', upgrade.index + 1, compute, 'CU', upgrade.quote)
  }
} else {
  const { compute } = await simulateStep(review)
  console.log(
    'Finalized slot',
    review.slot,
    'step',
    review.step.index + 1,
    'of',
    totalSteps,
    review.step.title,
  )
  console.log('Simulated unsigned debit', sol(BigInt(review.step.debit)), 'SOL at', compute, 'CU')
  console.log('Total estimate', sol(BigInt(review.total)), 'SOL. The launch guard is not active.')
}

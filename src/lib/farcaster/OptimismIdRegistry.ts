import { createPublicClient, http, parseAbi, Address } from 'viem';
import { optimism } from 'viem/chains';

/**
 * Optimism Id Registry helper - verifies Farcaster custody by fid
 * Requires OP RPC URL: NEXT_PUBLIC_OPTIMISM_MAINNET_RPC_URL
 * And Id Registry address via FARCASTER_ID_REGISTRY_ADDRESS
 */
export async function custodyOf(fid: number): Promise<string> {
  const rpcUrl = process.env.NEXT_PUBLIC_OPTIMISM_MAINNET_RPC_URL || 'https://mainnet.optimism.io';
  const idRegistryAddress = process.env.FARCASTER_ID_REGISTRY_ADDRESS as Address | undefined;
  if (!idRegistryAddress) throw new Error('FARCASTER_ID_REGISTRY_ADDRESS env var is required');

  const client = createPublicClient({ chain: optimism, transport: http(rpcUrl) });
  const abi = parseAbi([ 'function custodyOf(uint256 fid) view returns (address)' ]);
  const addr = await client.readContract({
    address: idRegistryAddress,
    abi,
    functionName: 'custodyOf',
    args: [BigInt(fid)],
  });
  return addr as string;
}



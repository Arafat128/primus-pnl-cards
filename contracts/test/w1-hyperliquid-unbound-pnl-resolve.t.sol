// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {PnLReceiptRegistry} from "../src/PnLReceiptRegistry.sol";
import {
    IPrimusZKTLS,
    Attestation,
    AttNetworkRequest,
    AttNetworkResponseResolve,
    Attestor
} from "../src/interfaces/IPrimusZKTLS.sol";

contract MockVerifierW1HlResolve is IPrimusZKTLS {
    function verifyAttestation(Attestation calldata) external pure override {}
}

/// @notice Regression test for W1-02: _validateHyperliquidResolves ignores unknown keyNames
///         (such as "pnl" -> "$.time") and never checks parseType, allowing forged trillion-dollar PnL.
contract W1HyperliquidUnboundPnlResolveTest is Test {
    PnLReceiptRegistry internal registry;
    address internal constant ATTACKER = 0x000000000000000000000000000000000000bEEF;
    uint64 internal constant NOW_TS = 1_797_940_000;

    function setUp() public {
        vm.warp(NOW_TS);
        registry = new PnLReceiptRegistry(address(new MockVerifierW1HlResolve()));
    }

    function _baseHlAtt(AttNetworkResponseResolve[] memory resolves, string memory data)
        internal
        pure
        returns (Attestation memory att)
    {
        Attestor[] memory attestors = new Attestor[](1);
        attestors[0] = Attestor(address(0x5Ed3176045F68617B0958a61ac1868875C98C14d), "https://primuslabs.xyz");
        bytes[] memory sigs = new bytes[](1);
        sigs[0] = hex"deadbeef";

        att = Attestation({
            recipient: ATTACKER,
            request: AttNetworkRequest({
                url: "https://api.hyperliquid.xyz/info",
                header: "",
                method: "POST",
                body: '{"type":"clearinghouseState","user":"0x000000000000000000000000000000000000beef"}'
            }),
            reponseResolve: resolves,
            data: data,
            attConditions: "",
            timestamp: NOW_TS * 1000,
            additionParams: '{"algorithmType":"proxytls"}',
            attestors: attestors,
            signatures: sigs
        });
    }

    function testRejectsSpoofedPnlResolveBoundToTimestamp() public {
        AttNetworkResponseResolve[] memory resolves = new AttNetworkResponseResolve[](2);
        resolves[0] = AttNetworkResponseResolve("accountValue", "json", "$.marginSummary.accountValue");
        resolves[1] = AttNetworkResponseResolve("pnl", "json", "$.time");

        Attestation memory att = _baseHlAtt(
            resolves,
            '{"accountValue":"0.0","pnl":"1797940000000"}'
        );

        vm.expectRevert(PnLReceiptRegistry.InvalidResponseResolve.selector);
        registry.anchorReceipt(att);
    }

    function testRejectsNonJsonParseTypeInHyperliquidResolve() public {
        AttNetworkResponseResolve[] memory resolves = new AttNetworkResponseResolve[](1);
        resolves[0] = AttNetworkResponseResolve("accountValue", "regex", "$.marginSummary.accountValue");

        Attestation memory att = _baseHlAtt(
            resolves,
            '{"accountValue":"999999999.00"}'
        );

        vm.expectRevert(PnLReceiptRegistry.InvalidResponseResolve.selector);
        registry.anchorReceipt(att);
    }
}

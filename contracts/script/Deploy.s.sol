// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {PnLReceiptRegistry} from "../src/PnLReceiptRegistry.sol";

contract DeployPnLReceiptRegistry is Script {
    address constant DEFAULT_PRIMUS_BSC_TESTNET = 0x094CF04C4e59f30773FFeC1bb467f92B8D5904Ad;

    function run() external returns (PnLReceiptRegistry registry) {
        address verifier = vm.envOr("PRIMUS_VERIFIER_ADDRESS", DEFAULT_PRIMUS_BSC_TESTNET);
        vm.startBroadcast();
        registry = new PnLReceiptRegistry(verifier);
        vm.stopBroadcast();
        console2.log("PnLReceiptRegistry deployed at:", address(registry));
        console2.log("Primus verifier:", verifier);
    }
}
